'use server'

import { getCurrentUser } from '@/actions/auth'
import { getPayload } from 'payload'
import config from '@payload-config'
import type { SowFormData } from '@/lib/document-generators'
import type { Package } from '@/types/payload-types'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { getStripe } from '@/lib/stripe'
import { createStripeInvoiceForOrder } from '@/lib/stripe/invoices'
import { resolveClientAccountStripeCustomer } from '@/lib/stripe/customers'
import { commitOrder, deliverInvoiceEmail } from '@/lib/orders/commitOrder'
import { prepareInvoicePaymentConfig } from '@/lib/stripe/paymentConfigs'
import {
  sendGenericInvoiceEmail,
  sendInvoiceCopyToAddresses,
  sendPaymentScheduleEmail,
  sendProposalEmailToAddresses,
  sendSowToAddresses,
  generateProposalEmail,
  generateProposalEmailText,
  type EmailAttachment,
} from '@/lib/payload/utils/genericInvoiceEmailTemplate'
import { buildPackageRecapPdf } from '@/lib/pdf-generators'
import {
  buildPackageDocumentPdf,
  mergePackageSowData,
  packageRef,
  packageToSowData,
  resolvePackageBillTo,
  type BillToOverride,
} from '@/lib/packages/documents'
import { buildWorkLines, type WorkCategory } from '@/lib/packages/workLines'
import { mergePackageRecap, type PackageRecapData } from '@/lib/packages/recap'
import { getPackageRecapModel } from '@/actions/packageWork'
import { nextOrderNumber } from '@/lib/payload/utils/orderNumber'
import { normalizeSowItems } from '@/lib/sow/clauses'
import { markDocumentSent } from '@/lib/documents/status'
import { accountScopeWhere } from '@/lib/auth/staffScope'
import { isMcpRequest } from '@/lib/payload/access/mcpMoney'

/**
 * A proposal that has really gone to the client — emailed, scheduled to Stripe,
 * or invoiced — is no longer a draft. These send points never promoted it, so
 * most sent proposals still read `draft` (and the client portal can't tell an
 * unsent draft from a live proposal). Only `draft` moves; `accepted`/`archived`
 * are left alone. Skipped under the MCP marker: `status` is a money field there.
 * Non-fatal — the send already happened.
 */
async function promoteDraftToSent(payload: Awaited<ReturnType<typeof getPayload>>, pkg: any) {
  if (!pkg?.id || pkg.type !== 'proposal' || pkg.status !== 'draft') return
  if (isMcpRequest(null)) return
  try {
    await payload.update({ collection: 'packages', id: pkg.id, data: { status: 'sent' } as any })
  } catch (err) {
    console.error('[promoteDraftToSent]', pkg.id, err)
  }
}

const APP_BASE = process.env.NEXT_PUBLIC_SERVER_URL ?? 'https://app.orcaclub.pro'

/** Resolve the portal username for a client account — needed to build print URLs. */
async function getClientUsername(
  payload: Awaited<ReturnType<typeof getPayload>>,
  clientAccountId: string,
): Promise<string | null> {
  try {
    const { docs } = await payload.find({
      collection: 'users',
      where: { clientAccount: { equals: clientAccountId } },
      depth: 0,
      limit: 1,
    })
    return (docs[0] as any)?.username ?? null
  } catch {
    return null
  }
}

/**
 * Resolve an Order invoiceType from a payment-schedule entry.
 * Prefers the explicit entryType field; falls back to the legacy label heuristic
 * for entries created before entryType existed.
 */
function resolveInvoiceType(entry: {
  entryType?: string | null
  label?: string | null
}): 'deposit' | 'installment' | 'balance' {
  if (entry.entryType === 'deposit' || entry.entryType === 'installment' || entry.entryType === 'balance') {
    return entry.entryType
  }
  const label = (entry.label ?? '').toLowerCase()
  if (label.includes('deposit')) return 'deposit'
  if (label.includes('final') || label.includes('balance')) return 'balance'
  return 'installment'
}

export async function createPackage({
  name,
  description,
  coverMessage,
  notes,
  lineItems,
}: {
  name: string
  description?: string
  coverMessage?: string
  notes?: string
  lineItems: Array<{
    name: string
    description?: string
    /** Optional: a catalog line (`sourceServiceItem`) is priced server-side from the item's defaultPrice. */
    price?: number
    quantity?: number
    /** Hourly catalog lines: hours worked; the server prices the line as defaultRate × hours. */
    hours?: number
    isRecurring?: boolean
    recurringInterval?: 'month' | 'year'
    stripePriceId?: string
    sourceServiceItem?: string
  }>
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot create packages' }

    const payload = await getPayload({ config })

    const pkg = await payload.create({
      collection: 'packages',
      data: {
        name,
        description,
        coverMessage,
        notes,
        // `price` is required on the stored row but may be omitted here: a catalog
        // line is priced in beforeChange (fields/linePriceFromServiceItem.ts).
        lineItems: lineItems as Package['lineItems'],
        type: 'template',
        status: 'draft',
      },
      depth: 0, // never return populated user/client docs
    })

    return { success: true, package: pkg }
  } catch (error) {
    console.error('[createPackage]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to create package' }
  }
}

export async function createPackageFromSow(
  sowData: SowFormData,
): Promise<{ success: boolean; id?: string; error?: string }> {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot create packages' }

    const payload = await getPayload({ config })

    const name = sowData.projectName.trim() || sowData.clientName.trim() || 'New Package'
    const description = sowData.projectOverview || undefined

    // Scope items → coverMessage. Descriptions fold into the line, matching how
    // packageToSowData reads them back out.
    const scopeLines = normalizeSowItems(sowData.scopeItems)
      .map(i => (i.description?.trim() ? `${i.title} — ${i.description.trim()}` : i.title))
    const coverMessage = scopeLines.length > 0
      ? scopeLines.map((s, i) => `${i + 1}. ${s}`).join('\n')
      : undefined

    // Milestones + terms → notes
    const milestoneLines = sowData.milestones
      .filter(m => m.name.trim())
      .map(m => {
        const parts = [m.name]
        if (m.date) parts.push(`(${m.date})`)
        if (m.notes) parts.push(`— ${m.notes}`)
        return parts.join(' ')
      })
    const termsLines = [
      `Net Days: ${sowData.netDays || '30'}`,
      `Late Fee: ${sowData.lateFee || '1.5'}%/mo`,
      `Revisions: ${sowData.revisionRounds || '2'} rounds${sowData.revisionRate ? ` @ $${sowData.revisionRate}/hr` : ''}`,
      sowData.contractTerm ? `Term: ${sowData.contractTerm}` : '',
      sowData.pricingType !== 'project' && sowData.billingCycle ? `Billing: ${sowData.billingCycle}` : '',
    ].filter(Boolean)
    const notesSections = [
      milestoneLines.length > 0 ? `Milestones:\n${milestoneLines.join('\n')}` : '',
      termsLines.length > 0 ? `Terms:\n${termsLines.join('\n')}` : '',
    ].filter(Boolean)
    const notes = notesSections.length > 0 ? notesSections.join('\n\n') : undefined

    // Line items
    const lineItems: Array<{
      name: string
      price: number
      quantity: number
      isRecurring: boolean
      recurringInterval?: 'month' | 'year'
    }> = []

    if (sowData.pricingType === 'project' || sowData.pricingType === 'both') {
      for (const item of sowData.projectItems.filter(i => i.desc.trim())) {
        lineItems.push({ name: item.desc, price: parseFloat(item.amount) || 0, quantity: 1, isRecurring: false })
      }
    }
    if (sowData.pricingType === 'retainer' || sowData.pricingType === 'both') {
      for (const item of sowData.retainerItems.filter(i => i.desc.trim())) {
        lineItems.push({ name: item.desc, price: parseFloat(item.amount) || 0, quantity: 1, isRecurring: true, recurringInterval: 'month' })
      }
    }

    // Payment schedule — convert percentages to dollar amounts
    const total = lineItems.reduce((s, i) => s + i.price * i.quantity, 0)
    const paymentSchedule = sowData.paymentSchedule
      .filter(e => e.label.trim())
      .map(e => ({
        label: e.label,
        amount: Math.round(total * (parseFloat(e.pct) || 0) / 100 * 100) / 100,
      }))

    const pkg = await payload.create({
      collection: 'packages',
      data: {
        name,
        description,
        coverMessage,
        notes,
        lineItems,
        paymentSchedule,
        type: 'template',
        status: 'draft',
      },
    })

    return { success: true, id: pkg.id }
  } catch (error) {
    console.error('[createPackageFromSow]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to create package' }
  }
}

/**
 * Create a Scope of Work document (files collection) prefilled from a package's
 * line items, client, and terms. The document opens editable in the Files tab's
 * SOW builder for final review before generating the contract PDF.
 */
export async function createSowFromPackage(packageId: string, projectId?: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg) return { success: false, error: 'Package not found' }

    const sowData = packageToSowData(pkg)

    const linkedProjectId =
      projectId ??
      (typeof (pkg as any).projectRef === 'string'
        ? (pkg as any).projectRef
        : (pkg as any).projectRef?.id) ??
      undefined

    // File it against the client too, so the SOW shows up on the client record
    // and not only under its project.
    const linkedClientId =
      (typeof (pkg as any).clientAccount === 'string'
        ? (pkg as any).clientAccount
        : (pkg as any).clientAccount?.id) ?? undefined

    const doc = await payload.create({
      collection: 'files',
      data: {
        name: `SOW — ${pkg.name}`,
        description: `Scope of Work generated from package "${pkg.name}"`,
        fileType: 'document',
        documentTemplate: 'sow',
        documentBrand: 'orcaclub',
        documentData: sowData,
        ...(linkedProjectId ? { project: linkedProjectId } : {}),
        ...(linkedClientId ? { clientAccount: linkedClientId } : {}),
      } as any,
    })

    revalidatePath(`/u/${user.username}/files`)

    return { success: true, id: doc.id }
  } catch (error) {
    console.error('[createSowFromPackage]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to create SOW' }
  }
}

/**
 * A package's authoritative Scope of Work data: the linked SOW document's saved
 * form data when one exists, otherwise the standard derivation. Everything that
 * renders or sends a package SOW goes through this, so an edited contract is
 * never sent as the un-edited standard text.
 */
async function resolvePackageSowData(payload: any, pkg: any): Promise<SowFormData> {
  const linked = pkg?.sowDocument
  const linkedId = typeof linked === 'string' ? linked : linked?.id
  if (!linkedId) return packageToSowData(pkg)

  const file = typeof linked === 'object' && linked?.documentData
    ? linked
    : await payload.findByID({ collection: 'files', id: linkedId, depth: 0 }).catch(() => null)

  if (!file?.documentData) return packageToSowData(pkg)
  return mergePackageSowData(packageToSowData(pkg), file.documentData as Partial<SowFormData>, pkg)
}

/**
 * The package's own Scope and Deliverables, handed to the editor so a document
 * that has drifted from its package can be reset back to them on purpose. The
 * saved document owns these lists otherwise — see `mergePackageSowData`.
 */
function packageSowItems(derived: SowFormData) {
  return { scopeItems: derived.scopeItems ?? [], deliverables: derived.deliverables ?? [] }
}

/**
 * The SOW form data for a package: the linked Scope of Work document's saved
 * data when one exists, otherwise a fresh draft derived from the package.
 *
 * Staff edit terms and clause wording against this, so a package that already
 * has a SOW document reopens with those edits rather than resetting to standard.
 */
export async function getPackageSowDraft(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false as const, error: 'Unauthorized' }

    const payload = await getPayload({ config })
    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg) return { success: false as const, error: 'Package not found' }

    const linked = (pkg as any).sowDocument
    const linkedId = typeof linked === 'string' ? linked : linked?.id

    if (linkedId) {
      const file = typeof linked === 'object' && linked?.documentData
        ? linked
        : await payload.findByID({ collection: 'files', id: linkedId, depth: 0 }).catch(() => null)

      if (file?.documentData) {
        // Staff-written wording and lists persist; pricing follows the package.
        const fromPackage = packageToSowData(pkg)
        return {
          success: true as const,
          documentId: String(file.id),
          documentName: file.name ?? null,
          sowData: mergePackageSowData(fromPackage, file.documentData as Partial<SowFormData>, pkg),
          packageItems: packageSowItems(fromPackage),
        }
      }
    }

    // No document yet — seed the Service Provider contact from whoever is
    // signed in, so notices and the parties block name a real person rather
    // than the generic studio address. Editable either way.
    const derived = packageToSowData(pkg)
    return {
      success: true as const,
      documentId: null,
      documentName: null,
      sowData: { ...derived, providerContact: user.email || derived.providerContact },
      packageItems: packageSowItems(derived),
    }
  } catch (error) {
    console.error('[getPackageSowDraft]', error)
    return { success: false as const, error: 'Failed to load the SOW draft' }
  }
}

/**
 * Save a package's Scope of Work as a document in the Files collection, so it
 * shows up alongside every other contract and reopens in the SOW builder.
 * Creates the document and links it to the package on first save; updates it
 * after that.
 */
export async function savePackageSowDocument(packageId: string, sowData: SowFormData) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false as const, error: 'Unauthorized' }

    const payload = await getPayload({ config })
    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 0 })
    if (!pkg) return { success: false as const, error: 'Package not found' }

    const linked = (pkg as any).sowDocument
    const linkedId = typeof linked === 'string' ? linked : linked?.id

    const linkedProjectId =
      (typeof (pkg as any).projectRef === 'string'
        ? (pkg as any).projectRef
        : (pkg as any).projectRef?.id) ?? undefined

    // File it against the client too, so the SOW shows up on the client record
    // and not only under its project.
    const linkedClientId =
      (typeof (pkg as any).clientAccount === 'string'
        ? (pkg as any).clientAccount
        : (pkg as any).clientAccount?.id) ?? undefined

    if (linkedId) {
      // Re-file on every save, not just at creation. The name, the owning client,
      // and the project all follow the package — a package reassigned after its
      // SOW existed used to leave the document filed under the previous client
      // while printing the new one's name inside.
      const updated = await payload.update({
        collection: 'files',
        id: linkedId,
        data: {
          name: `SOW — ${pkg.name}`,
          documentData: sowData,
          packageRef: packageId,
          ...(linkedProjectId ? { project: linkedProjectId } : {}),
          ...(linkedClientId ? { clientAccount: linkedClientId } : {}),
        } as any,
      })
      revalidatePath(`/u/${user.username}/files`)
      return { success: true as const, id: String(updated.id), created: false }
    }

    const doc = await payload.create({
      collection: 'files',
      data: {
        name: `SOW — ${pkg.name}`,
        description: `Scope of Work generated from package "${pkg.name}"`,
        fileType: 'document',
        documentTemplate: 'sow',
        documentBrand: 'orcaclub',
        documentData: sowData,
        packageRef: packageId,
        ...(linkedProjectId ? { project: linkedProjectId } : {}),
        ...(linkedClientId ? { clientAccount: linkedClientId } : {}),
      } as any,
    })

    await payload.update({
      collection: 'packages',
      id: packageId,
      data: { sowDocument: doc.id } as any,
    })

    revalidatePath(`/u/${user.username}/files`)
    return { success: true as const, id: String(doc.id), created: true }
  } catch (error) {
    console.error('[savePackageSowDocument]', error)
    return { success: false as const, error: 'Failed to save the SOW document' }
  }
}

export async function assignPackageToClient({
  packageId,
  clientAccountId,
  proposalName,
}: {
  packageId: string
  clientAccountId: string
  proposalName?: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot assign packages' }

    const payload = await getPayload({ config })

    const template = await payload.findByID({
      collection: 'packages',
      id: packageId,
      depth: 0,
    })

    if (!template || template.type !== 'template') {
      return { success: false, error: 'Package template not found' }
    }

    const proposal = await payload.create({
      collection: 'packages',
      data: {
        name: proposalName?.trim() || template.name,
        description: template.description,
        coverMessage: template.coverMessage,
        notes: template.notes,
        type: 'proposal',
        status: 'draft',
        clientAccount: clientAccountId,
        sourcePackage: packageId,
        // Start with every template option selected — staff usually keep all
        // of them and can still uncheck in the proposal editor
        lineItems: (template.lineItems ?? []).map(({ id: _id, ...item }: any) => item),
      } as any,
    })

    revalidatePath(`/u/${user.username}/clients/${clientAccountId}`)

    return { success: true, proposal }
  } catch (error) {
    console.error('[assignPackageToClient]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to assign package' }
  }
}

/**
 * Package templates, newest first. With `clientId`, that client's packages
 * (proposals and anything else assigned to them) instead.
 */
export async function getPackages(opts: { clientId?: string } = {}) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, packages: [] as any[], error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const { docs } = await payload.find({
      collection: 'packages',
      where: opts.clientId ? { clientAccount: { equals: opts.clientId } } : { type: { equals: 'template' } },
      sort: '-updatedAt',
      limit: 100,
      depth: 0,
    })

    return { success: true, packages: docs }
  } catch (error) {
    console.error('[getPackages]', error)
    return { success: false, packages: [] as any[], error: error instanceof Error ? error.message : 'Failed' }
  }
}

/**
 * Point a package at a project, or clear the link.
 *
 * Deliberately narrow. `updatePackage` also rewrites the line items and resets
 * an accepted proposal's status back to `sent`, which is right when the money
 * changed and wrong when all that changed is which project the work belongs to.
 */
export async function linkPackageToProject(packageId: string, projectId: string | null) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false as const, error: 'Unauthorized' }

    const payload = await getPayload({ config })
    await payload.update({
      collection: 'packages',
      id: packageId,
      data: { projectRef: projectId || null } as any,
    })

    if (projectId) revalidatePath(`/u/${user.username}/projects/${projectId}`)
    return { success: true as const }
  } catch (error) {
    console.error('[linkPackageToProject]', error)
    return { success: false as const, error: 'Failed to link the package' }
  }
}

export async function updatePackage({
  packageId,
  name,
  description,
  coverMessage,
  notes,
  lineItems,
  projectRef,
}: {
  packageId: string
  name: string
  description?: string
  coverMessage?: string
  notes?: string
  lineItems: Array<{
    name: string
    description?: string
    price: number
    quantity?: number
    isRecurring?: boolean
    recurringInterval?: 'month' | 'year'
  }>
  projectRef?: string | null
}) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const existing = await payload.findByID({ collection: 'packages', id: packageId, depth: 0 })
    const currentStatus = (existing as any)?.status
    const statusReset = currentStatus === 'accepted' ? { status: 'sent' as const } : currentStatus === 'draft' ? { status: 'sent' as const } : {}

    const pkg = await payload.update({
      collection: 'packages',
      id: packageId,
      data: { name, description, coverMessage, notes, lineItems, projectRef: projectRef || null, ...statusReset } as any,
    })

    return { success: true, package: pkg }
  } catch (error) {
    console.error('[updatePackage]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to update package' }
  }
}

export async function getClientAccountsList() {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, clients: [] as any[], error: 'Unauthorized' }

    const payload = await getPayload({ config })

    // Admin / MCP: every account. `user`: only accounts they're assigned to.
    const scope = await accountScopeWhere(payload, user, 'id')

    const { docs } = await payload.find({
      collection: 'client-accounts',
      ...(scope ? { where: scope as any } : {}),
      depth: 0,
      sort: 'name',
      limit: 200,
      select: { name: true, company: true },
    })

    return {
      success: true,
      clients: docs.map((c: any) => ({
        id: c.id,
        name: c.name,
        company: c.company ?? null,
      })),
    }
  } catch (error) {
    console.error('[getClientAccountsList]', error)
    return { success: false, clients: [] as any[], error: error instanceof Error ? error.message : 'Failed' }
  }
}

export async function deleteProposal(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })
    await payload.delete({ collection: 'packages', id: packageId })
    return { success: true }
  } catch (error) {
    console.error('[deleteProposal]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to delete' }
  }
}

export async function getProposalWithTemplate(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized', templateLineItems: [] as any[] }

    const payload = await getPayload({ config })

    const proposal = await payload.findByID({
      collection: 'packages',
      id: packageId,
      depth: 1,
    })

    if (!proposal) return { success: false, error: 'Not found', templateLineItems: [] as any[] }

    const sourceRef = (proposal as any).sourcePackage
    let templateLineItems: any[] = []

    if (sourceRef) {
      const templateId = typeof sourceRef === 'string' ? sourceRef : sourceRef.id
      const template = await payload.findByID({ collection: 'packages', id: templateId, depth: 0 })
      templateLineItems = (template?.lineItems ?? []) as any[]
    }

    return {
      success: true,
      templateLineItems,
      requestedItems: ((proposal as any).requestedItems ?? []) as Array<{ name: string; requestedAt?: string }>,
    }
  } catch (error) {
    console.error('[getProposalWithTemplate]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed', templateLineItems: [] as any[], requestedItems: [] as any[] }
  }
}

export async function getClientProposalTemplateItems(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized', items: [] as any[], requestedItems: [] as any[] }

    const payload = await getPayload({ config })

    const proposal = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!proposal || proposal.type !== 'proposal') {
      return { success: false, error: 'Not found', items: [] as any[], requestedItems: [] as any[] }
    }

    // Clients: verify this proposal belongs to their account
    if (user.role === 'client') {
      const proposalClientId =
        typeof proposal.clientAccount === 'string'
          ? proposal.clientAccount
          : (proposal.clientAccount as any)?.id
      const userClientId =
        typeof user.clientAccount === 'string'
          ? user.clientAccount
          : (user.clientAccount as any)?.id
      if (proposalClientId !== userClientId) {
        return { success: false, error: 'Not authorized', items: [] as any[], requestedItems: [] as any[] }
      }
    }

    const sourceRef = (proposal as any).sourcePackage
    let templateItems: any[] = []
    if (sourceRef) {
      const templateId = typeof sourceRef === 'string' ? sourceRef : sourceRef.id
      const template = await payload.findByID({ collection: 'packages', id: templateId, depth: 0 })
      templateItems = (template?.lineItems ?? []) as any[]
    }

    return {
      success: true,
      items: templateItems,
      requestedItems: ((proposal as any).requestedItems ?? []) as Array<{ name: string; requestedAt?: string }>,
    }
  } catch (error) {
    console.error('[getClientProposalTemplateItems]', error)
    return { success: false, error: 'Failed', items: [] as any[], requestedItems: [] as any[] }
  }
}

export async function requestPackageLineItem({
  packageId,
  itemName,
}: {
  packageId: string
  itemName: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role !== 'client') return { success: false, error: 'Only clients can request items' }

    const payload = await getPayload({ config })

    const proposal = await payload.findByID({ collection: 'packages', id: packageId, depth: 0 })
    if (!proposal || proposal.type !== 'proposal') return { success: false, error: 'Not found' }

    // Verify ownership
    const proposalClientId =
      typeof proposal.clientAccount === 'string'
        ? proposal.clientAccount
        : (proposal.clientAccount as any)?.id
    const userClientId =
      typeof user.clientAccount === 'string'
        ? user.clientAccount
        : (user.clientAccount as any)?.id
    if (proposalClientId !== userClientId) return { success: false, error: 'Not authorized' }

    const existing = ((proposal as any).requestedItems ?? []) as Array<{ name: string; requestedAt?: string }>
    const alreadyRequested = existing.some((r) => r.name === itemName)

    const newRequestedItems = alreadyRequested
      ? existing.filter((r) => r.name !== itemName)
      : [...existing, { name: itemName, requestedAt: new Date().toISOString() }]

    await payload.update({
      collection: 'packages',
      id: packageId,
      data: { requestedItems: newRequestedItems } as any,
      overrideAccess: true,
    })

    return { success: true, requested: !alreadyRequested }
  } catch (error) {
    console.error('[requestPackageLineItem]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed' }
  }
}

export async function getPackageTemplates() {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized', templates: [] }
    if (user.role === 'client') return { success: false, error: 'Unauthorized', templates: [] }

    const payload = await getPayload({ config })

    const { docs } = await payload.find({
      collection: 'packages',
      where: { type: { equals: 'template' } },
      sort: 'name',
      limit: 100,
      depth: 0,
    })

    return { success: true, templates: docs }
  } catch (error) {
    console.error('[getPackageTemplates]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to load templates', templates: [] }
  }
}

export interface CreateOrderFromPackageOpts {
  /**
   * 'invoice' (default) bills the whole package through Stripe and emails the client.
   * 'fulfill' records it as already settled: no Stripe invoice, no email, the order
   * created straight to `paid` with a fulfillmentNote for the audit trail. Mirrors
   * `sendScheduledPayment`'s fulfill mode, one package-wide order instead of one entry.
   */
  mode?: 'invoice' | 'fulfill'
  /** Why this package was fulfilled off-Stripe. Internal only — never emailed. */
  fulfillmentNote?: string
  /**
   * Stripe payment method configuration (`pmc_…`) deciding which methods the invoice
   * offers. Ignored when fulfilling — a fulfilled package raises no invoice.
   */
  paymentConfigId?: string
}

export async function createOrderFromPackage(
  packageId: string,
  daysUntilDue: number = 30,
  projectId?: string,
  opts?: CreateOrderFromPackageOpts,
) {
  // Track finalized Stripe invoice so we can void it if payload.create fails (orphan prevention)
  let finalizedInvoice: any = null
  let stripe: ReturnType<typeof getStripe> | null = null

  /** Fulfilled packages never touch Stripe and never email — see CreateOrderFromPackageOpts. */
  const fulfill = opts?.mode === 'fulfill'

  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({
      collection: 'packages',
      id: packageId,
      depth: 1,
    })

    if (!pkg || pkg.type !== 'proposal') {
      return { success: false, error: 'Package proposal not found' }
    }

    // Add-on items are optional extras the client hasn't purchased — never invoice them.
    const lineItems = ((pkg.lineItems ?? []) as any[]).filter((li: any) => !li.isAddOn)
    if (lineItems.length === 0) {
      return { success: false, error: 'Package has no billable line items to invoice' }
    }

    const clientAccount = pkg.clientAccount as any
    if (!clientAccount) {
      return { success: false, error: 'No client account associated with this proposal' }
    }

    const clientAccountId = typeof clientAccount === 'string' ? clientAccount : clientAccount.id
    // Only the invoice path needs a live Stripe customer — fulfilling bills nothing, so it
    // reuses whatever id the account already carries without calling Stripe at all. On the
    // billing path we resolve (and repair) rather than dead-ending on a missing id, the same
    // self-healing path the orders tab and retainer billing use.
    const existingCustomerId =
      typeof clientAccount === 'object' ? clientAccount.stripeCustomerId : null
    const stripeCustomerId = fulfill
      ? existingCustomerId
      : await resolveClientAccountStripeCustomer({
          payload,
          clientAccountId,
          email: typeof clientAccount === 'object' ? clientAccount.email : null,
          name: typeof clientAccount === 'object' ? clientAccount.name : null,
          existingCustomerId,
          metadata: { orcaclub_client_id: clientAccountId, created_via: 'orcaclub_package' },
        })

    const paymentConfig = await prepareInvoicePaymentConfig({
      explicit: opts?.paymentConfigId,
      clientAccountDefault:
        typeof clientAccount === 'object' ? clientAccount.defaultPaymentConfig : null,
    })

    const totalAmount = lineItems.reduce(
      (sum: number, item: any) => sum + (item.adjustedPrice ?? item.price ?? 0) * (item.quantity ?? 1),
      0
    )

    let orderNumber: string

    if (fulfill) {
      // Nothing is billed, so there is no Stripe invoice to take a number from.
      // nextOrderNumber() is the legacy INV- sequence kept for exactly this case.
      orderNumber = await nextOrderNumber(payload)
    } else {
      stripe = getStripe()

      // 1. Create Stripe invoice BEFORE touching the DB (create → attach items → finalize).
      //    Webhook looks up the order by stripeInvoiceId (more reliable than metadata).
      const { invoice: finalized } = await createStripeInvoiceForOrder({
        stripe,
        stripeCustomerId,
        daysUntilDue,
        paymentConfigId: paymentConfig.id,
        description: pkg.name,
        invoiceMetadata: { orcaclub_package_id: packageId },
        lines: lineItems.map((item: any) => {
          const qty = item.quantity ?? 1
          const unitPrice = item.adjustedPrice ?? item.price ?? 0
          const descParts = [
            item.name,
            qty > 1 ? `${qty} × $${unitPrice}` : null,
            item.description || null,
          ].filter(Boolean)
          return { description: descParts.join(' — '), amount: unitPrice * qty }
        }),
      })
      finalizedInvoice = finalized
      // Stripe assigns the invoice number at finalization — use it as the order number.
      orderNumber = finalized.number ?? finalized.id
    }

    // 4. Single commit with ALL data — triggers updateClientBalance exactly once, and
    //    proves the row survived before step 5 stamps its id into the payment schedule.
    //    Packages use 'name'; Orders use 'title' — mapped explicitly below.
    const order = await commitOrder(
      payload,
      {
        orderNumber,
        clientAccountId,
        projectRef: projectId,
        packageRef: packageId,
        invoiceType: 'full',
        amount: totalAmount,
        // A fulfilled package is settled the moment it is recorded — it never sits
        // pending, so it never lands on the client's outstanding balance.
        status: fulfill ? 'paid' : 'pending',
        stripeCustomerId,
        // commitOrder drops null/empty fields, so a fulfilled order never writes an
        // empty `stripeInvoiceId` — which is `unique` and would collide across them all.
        stripeInvoiceId: finalizedInvoice?.id ?? null,
        stripeInvoiceUrl: finalizedInvoice?.hosted_invoice_url ?? null,
        // Only meaningful on the invoice path — a fulfilled package raises no invoice.
        paymentConfigId: fulfill ? null : paymentConfig.id,
        paymentConfigName: fulfill ? null : paymentConfig.name,
        ...(fulfill
          ? {
              fulfilledAt: new Date().toISOString(),
              fulfillmentNote: opts?.fulfillmentNote?.trim() || null,
            }
          : {}),
        lineItems: lineItems.map((item: any) => ({
          title: item.name,        // Packages use 'name'; Orders use 'title'
          description: item.description ?? undefined,
          quantity: item.quantity ?? 1,
          price: item.adjustedPrice ?? item.price ?? 0,
          isRecurring: item.isRecurring ?? false,
        })),
      },
      {
        logLabel: 'createOrderFromPackage',
        // commitOrder re-reads the row before returning: an Orders afterChange hook can
        // abort the create's Mongo transaction while swallowing the error, handing back a
        // doc id for a row that was rolled back. That check happens before step 5 stamps
        // the id onto the payment schedule, so a failure leaves no wreckage.
        failureMessage: fulfill
          ? 'This payment could not be saved, so nothing was recorded — please try again.'
          : 'The invoice could not be saved, so this package was not billed. ' +
            'The Stripe invoice has been voided and nothing was charged — please try again.',
      },
    )

    // 5. Append an entry to paymentSchedule so the order shows in the schedule view.
    try {
      const existingSchedule = ((pkg as any).paymentSchedule ?? []) as any[]
      const dueDateStr = new Date(Date.now() + daysUntilDue * 86400000).toISOString().split('T')[0]
      await payload.update({
        collection: 'packages',
        id: packageId,
        data: {
          paymentSchedule: [
            ...existingSchedule,
            {
              label: fulfill ? 'Fulfillment' : 'Invoice',
              amount: totalAmount,
              dueDate: dueDateStr,
              orderId: order.id,
              // Stamped on both paths: it marks the entry as consumed, which is what
              // the schedule view reads to stop offering it for invoicing again.
              invoicedAt: new Date().toISOString(),
            },
          ],
        } as any,
      })
    } catch (e) {
      console.error('[createOrderFromPackage] Failed to update payment schedule:', e)
    }

    // Invoiced against this proposal → it has been sent.
    await promoteDraftToSent(payload, pkg)

    revalidatePath(`/u/${user.username}/clients`)

    // Awaited — a floating send dies with the serverless function once the action returns.
    // A fulfilled package was paid before it was recorded, so there is nothing to ask for.
    if (!fulfill) {
      await deliverInvoiceEmail('createOrderFromPackage', async () => {
        const clientUsername = await getClientUsername(payload, clientAccountId)
        const proposalPrintUrl = clientUsername
          ? `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
          : undefined
        await sendGenericInvoiceEmail(payload, order.id, user.id, proposalPrintUrl)
      })
    }

    return {
      success: true,
      invoiceUrl: finalizedInvoice?.hosted_invoice_url ?? null,
      orderNumber,
      orderId: order.id,
      fulfilled: fulfill,
    }
  } catch (error) {
    // If Stripe invoice was finalized but payload.create failed, void it
    // to prevent an orphaned Stripe invoice with no DB record.
    if (finalizedInvoice && stripe) {
      stripe.invoices.voidInvoice(finalizedInvoice.id).catch((e: any) =>
        console.error('[createOrderFromPackage] Failed to void orphaned Stripe invoice:', e)
      )
    }
    console.error('[createOrderFromPackage]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to create invoice' }
  }
}

export async function savePaymentSchedule(
  packageId: string,
  entries: Array<{ label: string; amount: number; dueDate?: string }>,
) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg || pkg.type !== 'proposal') {
      return { success: false, error: 'Package proposal not found' }
    }

    const updated = await payload.update({
      collection: 'packages',
      id: packageId,
      data: { paymentSchedule: entries } as any,
    })

    revalidatePath(`/u/${user.username}/clients`)

    await deliverInvoiceEmail('savePaymentSchedule', async () => {
      const clientAccount = pkg.clientAccount as any
      if (!clientAccount?.email) return
      const clientAccountId = typeof clientAccount === 'string' ? clientAccount : clientAccount.id
      const clientUsername = await getClientUsername(payload, clientAccountId)
      const proposalPrintUrl = clientUsername
        ? `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
        : undefined
      const totalAmount = entries.reduce((s, e) => s + e.amount, 0)
      await sendPaymentScheduleEmail(payload, {
        customerEmail: clientAccount.email,
        customerName: clientAccount.name ?? undefined,
        packageName: pkg.name,
        packageDescription: pkg.description ?? undefined,
        entries,
        totalAmount,
        proposalPrintUrl,
      })
    })

    return { success: true, schedule: (updated as any).paymentSchedule ?? [] }
  } catch (error) {
    console.error('[savePaymentSchedule]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to save schedule' }
  }
}

/**
 * Un-stamp every work entry consumed by an order — used when a scheduled payment fails
 * mid-flight, when its schedule entry is removed, or when Stripe voids the invoice. The
 * entries go back to pending so the next invoice can pick them up. Best-effort: a failure
 * here must never block the caller's primary operation. Returns how many were released.
 */
export async function releaseWorkEntriesForOrder(orderId: string): Promise<number> {
  if (!orderId) return 0
  try {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({
      collection: 'package-work-entries',
      where: { billedOrderId: { equals: orderId } },
      depth: 0,
      limit: 1000,
    })
    await Promise.all(
      (docs as any[]).map((d) =>
        payload
          .update({ collection: 'package-work-entries', id: d.id, data: { billedOrderId: '' } as any })
          .catch((e) => console.error('[releaseWorkEntriesForOrder] Failed to release entry:', d.id, e)),
      ),
    )
    return docs.length
  } catch (e) {
    console.error('[releaseWorkEntriesForOrder]', e)
    return 0
  }
}

export async function removeScheduleEntry(packageId: string, entryId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 0 })
    if (!pkg || pkg.type !== 'proposal') return { success: false, error: 'Package proposal not found' }

    const schedule = (pkg as any).paymentSchedule ?? []
    const entry = schedule.find((e: any) => e.id === entryId)
    if (!entry) return { success: false, error: 'Entry not found' }
    if (entry.invoicedAt) return { success: false, error: 'Cannot remove an entry that has already been invoiced via Stripe' }

    // Delete the pending order if one was created for this entry, releasing any work
    // entries it consumed back to pending first.
    if (entry.orderId && !entry.invoicedAt) {
      await releaseWorkEntriesForOrder(entry.orderId)
      try {
        await payload.delete({ collection: 'orders', id: entry.orderId })
      } catch (e) {
        console.error('[removeScheduleEntry] Failed to delete pending order:', e)
      }
    }

    const updated = await payload.update({
      collection: 'packages',
      id: packageId,
      data: { paymentSchedule: schedule.filter((e: any) => e.id !== entryId) } as any,
    })

    revalidatePath(`/u/${user.username}/clients`)
    return { success: true, schedule: (updated as any).paymentSchedule ?? [] }
  } catch (error) {
    console.error('[removeScheduleEntry]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to remove entry' }
  }
}

/**
 * Put an already-invoiced schedule entry back on the schedule as un-invoiced so it can
 * be sent again. Tears down only: voids the Stripe invoice, deletes the Payload order,
 * releases the work entries it consumed, then clears `orderId`/`invoicedAt` on the entry.
 *
 * Also the manual recovery path for a "ghost order" — a transaction abort can roll back
 * the order while leaving the entry stamped invoiced against an id that no longer exists.
 * That case still resets (and still releases stranded work entries).
 *
 * A paid order is never reset — resetting would detach a paid invoice.
 */
export async function resetScheduleEntry(packageId: string, entryId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 0 })
    if (!pkg || pkg.type !== 'proposal') return { success: false, error: 'Package proposal not found' }

    const schedule = ((pkg as any).paymentSchedule ?? []) as Array<{
      id: string
      orderId?: string | null
      invoicedAt?: string | null
    }>
    const entry = schedule.find((e) => e.id === entryId)
    if (!entry) return { success: false, error: 'Schedule entry not found' }

    const orderId = entry.orderId || null
    let order: any = null
    let orderWasMissing = false
    let stripeVoided = false

    if (orderId) {
      order = await payload
        .findByID({ collection: 'orders', id: orderId, depth: 0 })
        .catch(() => null)

      if (!order) {
        // Ghost order — the order was rolled back but the entry stayed stamped.
        orderWasMissing = true
      } else if (order.status === 'paid') {
        return {
          success: false,
          error: 'This payment has already been paid — reset would detach a paid invoice.',
        }
      }
    } else {
      orderWasMissing = true
    }

    // Void the Stripe invoice, then drop the order. Best-effort on Stripe: the point of
    // this action is unsticking a broken state, so a Stripe rejection (already void,
    // deleted, bad key) must never abort the reset.
    if (order) {
      if (order.stripeInvoiceId) {
        try {
          const stripe = getStripe()
          const invoice = await stripe.invoices.retrieve(order.stripeInvoiceId).catch(() => null)
          if (!invoice || invoice.status !== 'void') {
            await stripe.invoices.voidInvoice(order.stripeInvoiceId)
            stripeVoided = true
          }
        } catch (e) {
          console.error('[resetScheduleEntry] Failed to void Stripe invoice:', order.stripeInvoiceId, e)
        }
      }
      try {
        await payload.delete({ collection: 'orders', id: order.id })
      } catch (e) {
        console.error('[resetScheduleEntry] Failed to delete order:', order.id, e)
      }
    }

    // Release work entries even in the ghost case — that is exactly where they strand.
    const releasedWorkEntries = orderId ? await releaseWorkEntriesForOrder(orderId) : 0

    const updated = await payload.update({
      collection: 'packages',
      id: packageId,
      data: {
        paymentSchedule: schedule.map((e) =>
          e.id === entryId ? { ...e, orderId: null, invoicedAt: null } : e,
        ),
      } as any,
    })

    revalidatePath(`/u/${user.username}/clients`)

    return {
      success: true,
      schedule: (updated as any).paymentSchedule ?? [],
      releasedWorkEntries,
      orderWasMissing,
      stripeVoided,
    }
  } catch (error) {
    console.error('[resetScheduleEntry]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to reset entry' }
  }
}

export interface SendScheduledPaymentOpts {
  /**
   * 'invoice' (default) bills the entry through Stripe and emails the client.
   * 'fulfill' records it as already settled: no Stripe invoice, no email, the order
   * created straight to `paid` with a fulfillmentNote for the audit trail. Work lines
   * and the schedule entry are consumed exactly as they are on the invoice path.
   */
  mode?: 'invoice' | 'fulfill'
  /** Why this payment was fulfilled off-Stripe. Internal only — never emailed. */
  fulfillmentNote?: string
  /** Create the order + Stripe invoice but send no email. Ignored when fulfilling. */
  skipEmail?: boolean
  /**
   * Work entries to attach as $0 lines. Omit to attach every pending logged entry;
   * pass [] to attach none.
   */
  workLineIds?: string[]
  /** Staff-composed recap narrative (merged server-side before use). */
  recap?: Partial<PackageRecapData>
  /** Attach the recap PDF to the invoice email. */
  attachRecapPdf?: boolean
  /** Render the itemized work log in the invoice email body. */
  includeWorkInEmail?: boolean
  /**
   * Stripe payment method configuration (`pmc_…`) deciding which methods the invoice
   * offers. Ignored when fulfilling — a fulfilled payment raises no invoice.
   */
  paymentConfigId?: string
}

export async function sendScheduledPayment(
  packageId: string,
  entryId: string,
  projectId?: string,
  opts?: SendScheduledPaymentOpts,
) {
  let finalizedInvoice: any = null
  let stripe: ReturnType<typeof getStripe> | null = null
  /** Entries stamped in this run — unstamped if anything downstream throws. */
  const stampedEntryIds: string[] = []

  /** Fulfilled payments never touch Stripe and never email — see SendScheduledPaymentOpts. */
  const fulfill = opts?.mode === 'fulfill'
  const sendEmail = !fulfill && !opts?.skipEmail

  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg || pkg.type !== 'proposal') {
      return { success: false, error: 'Package proposal not found' }
    }

    const currentSchedule = ((pkg as any).paymentSchedule ?? []) as Array<{
      id: string
      label: string
      entryType?: 'deposit' | 'installment' | 'balance' | null
      amount: number
      dueDate?: string | null
      orderId?: string | null
      invoicedAt?: string | null
    }>

    const entry = currentSchedule.find((e) => e.id === entryId)
    if (!entry) return { success: false, error: 'Schedule entry not found' }
    if (entry.orderId) return { success: false, error: 'This entry has already been invoiced' }

    const clientAccount = pkg.clientAccount as any
    if (!clientAccount) return { success: false, error: 'No client account associated with this proposal' }

    const clientAccountId = typeof clientAccount === 'string' ? clientAccount : clientAccount.id
    // Only the invoice path needs a live Stripe customer — fulfilling bills nothing, so it
    // reuses whatever id the account already carries without calling Stripe at all.
    const existingCustomerId =
      typeof clientAccount === 'object' ? clientAccount.stripeCustomerId : null
    const stripeCustomerId = fulfill
      ? existingCustomerId
      : await resolveClientAccountStripeCustomer({
          payload,
          clientAccountId,
          email: typeof clientAccount === 'object' ? clientAccount.email : null,
          name: typeof clientAccount === 'object' ? clientAccount.name : null,
          existingCustomerId,
          metadata: { orcaclub_client_id: clientAccountId, created_via: 'orcaclub_package' },
        })

    // ── Pending work this invoice consumes ──────────────────────────────────────
    // Default: every pending logged entry. `workLineIds: []` attaches none.
    const { docs: pendingDocs } = await payload.find({
      collection: 'package-work-entries',
      where: {
        and: [
          { package: { equals: packageId } },
          { status: { equals: 'logged' } },
          { billedOrderId: { exists: false } },
        ],
      },
      depth: 0,
      sort: 'date',
      limit: 500,
    })
    // `exists: false` misses documents stored with an empty string — filter defensively.
    const allPending = (pendingDocs as any[]).filter((d) => !d.billedOrderId)
    const selected = opts?.workLineIds
      ? allPending.filter((d) => opts.workLineIds!.includes(d.id))
      : allPending
    const workLines = buildWorkLines(
      selected.map((d) => ({
        id: d.id as string,
        date: typeof d.date === 'string' ? d.date : new Date(d.date).toISOString(),
        description: d.description ?? null,
        hours: d.hours ?? null,
        category: (d.category ?? 'work') as WorkCategory,
      })),
    )

    const daysUntilDue = entry.dueDate
      ? Math.max(1, Math.round((new Date(entry.dueDate).getTime() - Date.now()) / 86400000))
      : 30

    const invoiceType = resolveInvoiceType(entry)

    const paymentConfig = await prepareInvoicePaymentConfig({
      explicit: opts?.paymentConfigId,
      clientAccountDefault:
        typeof clientAccount === 'object' ? clientAccount.defaultPaymentConfig : null,
    })

    let orderNumber: string

    if (fulfill) {
      // Nothing is billed, so there is no Stripe invoice to take a number from.
      // nextOrderNumber() is the legacy INV- sequence kept for exactly this case.
      orderNumber = await nextOrderNumber(payload)
    } else {
      stripe = getStripe()

      // The payment line carries the price; work lines ride along at $0 so the invoice
      // documents what the payment bought without changing the total.
      const { invoice: finalized } = await createStripeInvoiceForOrder({
        stripe,
        stripeCustomerId,
        daysUntilDue,
        paymentConfigId: paymentConfig.id,
        description: pkg.name,
        invoiceMetadata: {
          orcaclub_package_id: packageId,
          orcaclub_invoice_type: invoiceType,
          orcaclub_schedule_entry_id: entryId,
        },
        lines: [
          { description: `${entry.label} — ${pkg.name}`, amount: entry.amount },
          ...workLines.map((l) => ({ description: l.title, amount: 0 })),
        ],
      })
      finalizedInvoice = finalized
      orderNumber = finalized.number ?? finalized.id
    }

    // commitOrder verifies the row survived its own afterChange hooks BEFORE anything
    // below stamps that id onto work entries and the payment schedule — at this point
    // nothing has been stamped, so a throw here leaves no wreckage. Stripe field
    // omission matters: `stripeInvoiceId` is `unique`, so writing '' on a fulfilled
    // order would collide with every other fulfilled order.
    const order = await commitOrder(
      payload,
      {
        orderNumber,
        clientAccountId,
        projectRef: projectId,
        packageRef: packageId,
        invoiceType,
        invoiceNote: entry.label,
        amount: entry.amount,
        // A fulfilled payment is settled the moment it is recorded — it never sits
        // pending, so it never lands on the client's outstanding balance.
        status: fulfill ? 'paid' : 'pending',
        stripeCustomerId,
        stripeInvoiceId: finalizedInvoice?.id ?? null,
        stripeInvoiceUrl: finalizedInvoice?.hosted_invoice_url ?? null,
        // Only meaningful on the invoice path — a fulfilled payment raises no invoice.
        paymentConfigId: fulfill ? null : paymentConfig.id,
        paymentConfigName: fulfill ? null : paymentConfig.name,
        ...(fulfill
          ? {
              fulfilledAt: new Date().toISOString(),
              fulfillmentNote: opts?.fulfillmentNote?.trim() || null,
            }
          : {}),
        lineItems: [
          { title: entry.label, price: entry.amount, quantity: 1 },
          // Itemized work at $0 — covered by the payment line; the amount still balances.
          ...workLines.map((l) => ({ title: l.title, description: l.description, price: 0, quantity: 1 })),
        ],
      },
      {
        logLabel: 'sendScheduledPayment',
        failureMessage: fulfill
          ? 'This payment could not be saved, so nothing was recorded — please try again.'
          : 'The invoice could not be saved, so this payment was not recorded. ' +
            'The Stripe invoice has been voided and nothing was billed — please try again.',
      },
    )

    // ── Recap model — MUST be captured before stamping ──────────────────────────
    // getPackageRecapModel derives from *pending* (unstamped) work entries. The loop
    // below stamps `billedOrderId` on every entry this invoice consumed, after which
    // they are no longer pending and the recap would come back empty. So capture it
    // here and let the email IIFE below close over the result. Non-blocking: a failure
    // means "send without a recap PDF", never a failed invoice.
    let recapModelForEmail: PackageRecapData | null = null
    if (sendEmail && opts?.attachRecapPdf) {
      try {
        const recapResult = await getPackageRecapModel(packageId, entryId)
        if (recapResult.success) recapModelForEmail = recapResult.model
        else console.error('[sendScheduledPayment] Recap model unavailable:', recapResult.error)
      } catch (e) {
        console.error('[sendScheduledPayment] Recap model failed (sending without recap):', e)
      }
    }

    // ── Consume: stamp the entries this order carried ───────────────────────────
    for (const l of workLines) {
      try {
        await payload.update({
          collection: 'package-work-entries',
          id: l.entryId,
          data: { billedOrderId: order.id } as any,
        })
        stampedEntryIds.push(l.entryId)
      } catch (e) {
        console.error('[sendScheduledPayment] Failed to stamp work entry:', l.entryId, e)
      }
    }

    const updatedSchedule = currentSchedule.map((e) =>
      e.id === entryId
        ? { ...e, orderId: order.id, invoicedAt: new Date().toISOString() }
        : e
    )

    await payload.update({
      collection: 'packages',
      id: packageId,
      data: { paymentSchedule: updatedSchedule } as any,
    })

    revalidatePath(`/u/${user.username}/clients`)

    // Non-blocking: send "New Invoice" email to client (skipped when fulfilling, and when
    // skipEmail is set). The work section and the recap PDF are independently toggleable;
    // either failing must not stop the email, and the email failing must not stop the invoice.
    if (sendEmail) {
      await deliverInvoiceEmail('sendScheduledPayment', async () => {
        const clientUsername = await getClientUsername(payload, clientAccountId)
        const proposalPrintUrl = clientUsername
          ? `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
          : undefined

        const attachments: EmailAttachment[] = []
        if (opts?.attachRecapPdf && recapModelForEmail) {
          try {
            const merged = mergePackageRecap(recapModelForEmail, opts.recap)
            const pdf = await buildPackageRecapPdf({ ...merged, generatedOn: new Date().toISOString() })
            attachments.push({
              filename: `ORCACLUB-Recap-${entry.label.replace(/[^\w-]+/g, '-')}.pdf`,
              content: Buffer.from(pdf).toString('base64'),
              encoding: 'base64',
              contentType: 'application/pdf',
            })
          } catch (e) {
            console.error('[sendScheduledPayment] Recap PDF failed (sending without):', e)
          }
        }

        await sendGenericInvoiceEmail(payload, order.id, user.id, proposalPrintUrl, {
          workLog: opts?.includeWorkInEmail
            ? workLines.map((l) => ({ title: l.title, description: l.description }))
            : undefined,
          attachments: attachments.length ? attachments : undefined,
        })
      })
    }

    return {
      success: true,
      invoiceUrl: finalizedInvoice?.hosted_invoice_url ?? null,
      orderNumber,
      orderId: order.id,
      workLineCount: workLines.length,
      fulfilled: fulfill,
    }
  } catch (error) {
    // Release anything stamped before the failure, then void the orphaned invoice.
    if (stampedEntryIds.length > 0) {
      const cleanupPayload = await getPayload({ config }).catch(() => null)
      if (cleanupPayload) {
        await Promise.all(
          stampedEntryIds.map((id) =>
            cleanupPayload
              .update({ collection: 'package-work-entries', id, data: { billedOrderId: '' } as any })
              .catch((e) => console.error('[sendScheduledPayment] Failed to release work entry:', id, e)),
          ),
        )
      }
    }
    if (finalizedInvoice && stripe) {
      stripe.invoices.voidInvoice(finalizedInvoice.id).catch((e: any) =>
        console.error('[sendScheduledPayment] Failed to void orphaned Stripe invoice:', e)
      )
    }
    console.error('[sendScheduledPayment]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to send scheduled payment' }
  }
}

export async function createPartialInvoiceFromPackage(
  packageId: string,
  amount: number,
  label: string,
  daysUntilDue: number = 30,
  projectId?: string,
  /** Stripe payment method configuration (`pmc_…`) deciding which methods the invoice offers. */
  paymentConfigId?: string,
) {
  let finalizedInvoice: any = null
  let stripe: ReturnType<typeof getStripe> | null = null

  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    if (!amount || amount <= 0) {
      return { success: false, error: 'Amount must be greater than $0' }
    }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({
      collection: 'packages',
      id: packageId,
      depth: 1,
    })

    if (!pkg || pkg.type !== 'proposal') {
      return { success: false, error: 'Package proposal not found' }
    }

    const lineItems = (pkg.lineItems ?? []) as any[]
    if (lineItems.length === 0) {
      return { success: false, error: 'Package has no line items' }
    }

    const clientAccount = pkg.clientAccount as any
    if (!clientAccount) {
      return { success: false, error: 'No client account associated with this proposal' }
    }

    const clientAccountId = typeof clientAccount === 'string' ? clientAccount : clientAccount.id

    stripe = getStripe()

    const stripeCustomerId = await resolveClientAccountStripeCustomer({
      payload,
      stripe,
      clientAccountId,
      email: typeof clientAccount === 'object' ? clientAccount.email : null,
      name: typeof clientAccount === 'object' ? clientAccount.name : null,
      existingCustomerId: typeof clientAccount === 'object' ? clientAccount.stripeCustomerId : null,
      metadata: { orcaclub_client_id: clientAccountId, created_via: 'orcaclub_package' },
    })

    const paymentConfig = await prepareInvoicePaymentConfig({
      explicit: paymentConfigId,
      clientAccountDefault:
        typeof clientAccount === 'object' ? clientAccount.defaultPaymentConfig : null,
    })

    // Map label to invoiceType
    const invoiceType = label.toLowerCase().includes('deposit') ? 'deposit'
      : label.toLowerCase().includes('milestone') ? 'installment'
      : label.toLowerCase().includes('final') ? 'balance'
      : 'installment'

    // 1. Create → attach the single partial line item → finalize
    const { invoice: finalized } = await createStripeInvoiceForOrder({
      stripe,
      stripeCustomerId,
      daysUntilDue,
      paymentConfigId: paymentConfig.id,
      description: pkg.name,
      invoiceMetadata: {
        orcaclub_package_id: packageId,
        orcaclub_invoice_type: invoiceType,
      },
      lines: [{ description: `${label} — ${pkg.name}`, amount }],
    })
    finalizedInvoice = finalized
    const orderNumber = finalized.number ?? finalized.id

    // 4. Create order record
    const order = await commitOrder(
      payload,
      {
        orderNumber,
        clientAccountId,
        projectRef: projectId,
        packageRef: packageId,
        invoiceType,
        invoiceNote: label,
        amount,
        stripeCustomerId,
        stripeInvoiceId: finalizedInvoice.id,
        stripeInvoiceUrl: finalizedInvoice.hosted_invoice_url,
        paymentConfigId: paymentConfig.id,
        paymentConfigName: paymentConfig.name,
        lineItems: [{ title: label, price: amount, quantity: 1 }],
      },
      {
        logLabel: 'createPartialInvoiceFromPackage',
        failureMessage:
          `"${label}" could not be saved, so it was not billed. ` +
          'The Stripe invoice has been voided and nothing was charged — please try again.',
      },
    )

    revalidatePath(`/u/${user.username}/clients`)

    return {
      success: true,
      invoiceUrl: finalizedInvoice.hosted_invoice_url,
      orderNumber,
      orderId: order.id,
    }
  } catch (error) {
    if (finalizedInvoice && stripe) {
      stripe.invoices.voidInvoice(finalizedInvoice.id).catch((e: any) =>
        console.error('[createPartialInvoiceFromPackage] Failed to void orphaned Stripe invoice:', e)
      )
    }
    console.error('[createPartialInvoiceFromPackage]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to create partial invoice' }
  }
}

/** Internal: create a Stripe invoice for one schedule entry, persist the order, and send an invoice email. */
async function _sendScheduleEntryInvoice(
  payload: Awaited<ReturnType<typeof getPayload>>,
  stripe: ReturnType<typeof getStripe>,
  entry: { id: string; label: string; entryType?: 'deposit' | 'installment' | 'balance' | null; amount: number; dueDate?: string | null },
  packageId: string,
  proposalName: string,
  clientAccountId: string,
  stripeCustomerId: string,
  actorUserId: string,
  /** Already-resolved preset — the caller runs the precedence chain once for the whole push. */
  paymentConfig: { id: string | null; name: string | null } = { id: null, name: null },
): Promise<{ orderId: string; invoiceUrl: string | null }> {
  const daysUntilDue = entry.dueDate
    ? Math.max(1, Math.round((new Date(entry.dueDate).getTime() - Date.now()) / 86400000))
    : 30

  const invoiceType = resolveInvoiceType(entry)

  const { invoice: finalizedInvoice } = await createStripeInvoiceForOrder({
    stripe,
    stripeCustomerId,
    daysUntilDue,
    paymentConfigId: paymentConfig.id,
    description: proposalName,
    invoiceMetadata: { orcaclub_package_id: packageId, orcaclub_invoice_type: invoiceType },
    lines: [{ description: `${entry.label} — ${proposalName}`, amount: entry.amount }],
  })
  const orderNumber = finalizedInvoice.number ?? finalizedInvoice.id

  // The persistence guard matters more on this path than anywhere else. The caller
  // stamps this id onto the schedule entry, and if the stamp never lands the entry
  // stays unlinked — so the next push bills the same row again and the client gets a
  // second Stripe invoice and a second email for one payment. commitOrder verifies
  // before the email goes out, and voids so a retry starts clean instead of double-billing.
  // Note the void now also covers a throw from `payload.create` itself, which the old
  // hand-rolled guard did not — that case used to strand a live, payable invoice.
  const order = await commitOrder(
    payload,
    {
      orderNumber,
      clientAccountId,
      packageRef: packageId,
      invoiceType,
      invoiceNote: entry.label,
      amount: entry.amount,
      stripeCustomerId,
      stripeInvoiceId: finalizedInvoice.id,
      stripeInvoiceUrl: finalizedInvoice.hosted_invoice_url,
      paymentConfigId: paymentConfig.id,
      paymentConfigName: paymentConfig.name,
      lineItems: [{ title: entry.label, price: entry.amount, quantity: 1 }],
    },
    {
      logLabel: '_sendScheduleEntryInvoice',
      voidOnFailure: { stripe, invoiceId: finalizedInvoice.id as string },
      failureMessage:
        `"${entry.label}" could not be saved, so it was not billed. ` +
        'The Stripe invoice has been voided and nothing was charged — please try again.',
    },
  )

  await deliverInvoiceEmail('_sendScheduleEntryInvoice', async () => {
    const clientUsername = await getClientUsername(payload, clientAccountId)
    const proposalPrintUrl = clientUsername
      ? `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
      : undefined
    await sendGenericInvoiceEmail(payload, order.id, actorUserId, proposalPrintUrl)
  })

  return { orderId: order.id, invoiceUrl: finalizedInvoice.hosted_invoice_url ?? null }
}

/** Saves payment schedule entries to the DB. Does NOT create Orders — use Send Invoice for that. Admin/user only. */
export async function savePaymentScheduleOnly(
  packageId: string,
  entries: Array<{ label: string; amount: number; dueDate?: string }>,
) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 0 })
    if (!pkg || pkg.type !== 'proposal') return { success: false, error: 'Package proposal not found' }

    const existingSchedule = ((pkg as any).paymentSchedule ?? []) as Array<{
      id: string; label: string; amount: number; dueDate?: string | null; orderId?: string | null; invoicedAt?: string | null
    }>

    const statusReset = (pkg as any)?.status === 'accepted' ? { status: 'sent' } : {}

    // Preserve orderId/invoicedAt from existing entries at the same position
    // (entries that were already sent as Stripe invoices must not lose their link)
    const mergedEntries = entries.map((entry, i) => {
      const prev = existingSchedule[i]
      if (prev?.orderId) {
        return { ...entry, orderId: prev.orderId, ...(prev.invoicedAt ? { invoicedAt: prev.invoicedAt } : {}) }
      }
      return entry
    })

    await payload.update({
      collection: 'packages',
      id: packageId,
      data: { paymentSchedule: mergedEntries, ...statusReset } as any,
    })

    revalidatePath(`/u/${user.username}/clients`)
    return { success: true }
  } catch (error) {
    console.error('[savePaymentScheduleOnly]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to save schedule' }
  }
}

/** Sends Stripe invoices for all pending payment schedule entries. Admin/user only. */
export async function pushPackageSchedule(packageId: string, paymentConfigId?: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg || pkg.type !== 'proposal') return { success: false, error: 'Package proposal not found' }

    const currentSchedule = ((pkg as any).paymentSchedule ?? []) as Array<{
      id: string; label: string; amount: number; dueDate?: string | null; orderId?: string | null
    }>

    const pendingEntries = currentSchedule.filter(e => !e.orderId)
    if (pendingEntries.length === 0) return { success: false, error: 'No pending entries to push' }

    const clientAccount = pkg.clientAccount as any
    if (!clientAccount) return { success: false, error: 'No client account associated with this proposal' }

    const clientAccountId = typeof clientAccount === 'string' ? clientAccount : clientAccount.id
    const stripeCustomerId = typeof clientAccount === 'object' ? clientAccount.stripeCustomerId : null

    if (!stripeCustomerId) return { success: false, error: 'Client has no Stripe customer ID' }

    const stripe = getStripe()
    // Resolved once for the whole push rather than per entry — every invoice in one
    // schedule should offer the same methods.
    const paymentConfig = await prepareInvoicePaymentConfig({
      explicit: paymentConfigId,
      clientAccountDefault:
        typeof clientAccount === 'object' ? clientAccount.defaultPaymentConfig : null,
    })
    const invoiceUrls: string[] = []
    let updatedSchedule = [...currentSchedule]

    for (const entry of pendingEntries) {
      const { orderId, invoiceUrl } = await _sendScheduleEntryInvoice(
        payload, stripe, entry, packageId, pkg.name, clientAccountId, stripeCustomerId, user.id, paymentConfig,
      )

      updatedSchedule = updatedSchedule.map(e =>
        e.id === entry.id ? { ...e, orderId, invoicedAt: new Date().toISOString() } : e
      )

      await payload.update({
        collection: 'packages',
        id: packageId,
        data: { paymentSchedule: updatedSchedule } as any,
      })

      if (invoiceUrl) invoiceUrls.push(invoiceUrl)
    }

    // The schedule went out as Stripe invoices → the proposal has been sent.
    await promoteDraftToSent(payload, pkg)

    revalidatePath(`/u/${user.username}/clients`)
    return { success: true, invoiceUrls, count: pendingEntries.length }
  } catch (error) {
    console.error('[pushPackageSchedule]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to push schedule' }
  }
}

/** Client accepts a package — pushes all pending schedule entries or creates a full invoice, then marks the package as accepted. */
export async function acceptPackage(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const proposal = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!proposal || proposal.type !== 'proposal') return { success: false, error: 'Package not found' }

    // Verify ownership for clients
    if (user.role === 'client') {
      const proposalClientId = typeof proposal.clientAccount === 'string'
        ? proposal.clientAccount
        : (proposal.clientAccount as any)?.id
      const userClientId = typeof user.clientAccount === 'string'
        ? user.clientAccount
        : (user.clientAccount as any)?.id
      if (proposalClientId !== userClientId) return { success: false, error: 'Not authorized' }
    }

    if ((proposal as any).status === 'accepted') {
      return { success: false, error: 'This package has already been accepted.' }
    }

    const clientAccount = proposal.clientAccount as any
    const clientAccountId = typeof clientAccount === 'string' ? clientAccount : clientAccount?.id

    const schedule = ((proposal as any).paymentSchedule ?? []) as Array<{
      id: string; label: string; amount: number; dueDate?: string | null; orderId?: string | null
    }>
    const pendingEntries = schedule.filter(e => !e.orderId)
    // Add-on items are optional extras — excluded from the accepted/charged total.
    const lineItems = ((proposal.lineItems ?? []) as any[]).filter((li: any) => !li.isAddOn)

    if (pendingEntries.length === 0 && lineItems.length === 0) {
      return { success: false, error: 'This package has no items configured yet — contact your team.' }
    }

    const stripe = getStripe()
    const stripeCustomerId = await resolveClientAccountStripeCustomer({
      payload,
      stripe,
      clientAccountId,
      email: typeof clientAccount === 'object' ? clientAccount?.email : null,
      name: typeof clientAccount === 'object' ? clientAccount?.name : null,
      existingCustomerId: typeof clientAccount === 'object' ? clientAccount?.stripeCustomerId : null,
      metadata: { orcaclub_client_id: clientAccountId, created_via: 'orcaclub_package_accept' },
    })
    // A client accepting their own package gets whatever preset the account is set to —
    // there is no UI here to choose one, so only the standing defaults apply.
    const paymentConfig = await prepareInvoicePaymentConfig({
      clientAccountDefault:
        typeof clientAccount === 'object' ? clientAccount?.defaultPaymentConfig : null,
    })
    const invoiceUrls: string[] = []

    if (schedule.length > 0 && pendingEntries.length > 0) {
      // Push all pending schedule entries
      let updatedSchedule = [...schedule]

      for (const entry of pendingEntries) {
        const { orderId, invoiceUrl } = await _sendScheduleEntryInvoice(
          payload, stripe, entry, packageId, proposal.name, clientAccountId, stripeCustomerId, user.id, paymentConfig,
        )

        updatedSchedule = updatedSchedule.map(e =>
          e.id === entry.id ? { ...e, orderId, invoicedAt: new Date().toISOString() } : e
        )

        await payload.update({
          collection: 'packages',
          id: packageId,
          data: { paymentSchedule: updatedSchedule } as any,
        })

        if (invoiceUrl) invoiceUrls.push(invoiceUrl)
      }

      // Send a single acceptance confirmation showing the full payment schedule.
      // Awaited for the same reason as every other send here — a floating promise
      // dies with the serverless function the moment the action returns.
      await deliverInvoiceEmail('acceptPackage:schedule', async () => {
        const clientUsername = await getClientUsername(payload, clientAccountId)
        const proposalPrintUrl = clientUsername
          ? `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
          : undefined
        const totalAmount = schedule.reduce((s, e) => s + (e.amount ?? 0), 0)
        await sendPaymentScheduleEmail(payload, {
          customerName: typeof clientAccount === 'object' ? (clientAccount?.name ?? undefined) : undefined,
          customerEmail: typeof clientAccount === 'object' ? (clientAccount?.email ?? '') : '',
          packageName: proposal.name,
          packageDescription: (proposal as any).description ?? undefined,
          entries: schedule.map(e => ({ label: e.label, amount: e.amount, dueDate: e.dueDate ?? null })),
          totalAmount,
          proposalPrintUrl,
        })
      })
    } else if (lineItems.length > 0) {
      // No schedule — create one full invoice from all line items
      // `adjustedPrice ?? price` — the same basis createOrderFromPackage bills on.
      // Reading `price` alone here meant a staff-sent invoice and a client-accepted
      // one could quote two different totals for the same package.
      const unitPriceOf = (item: any) => item.adjustedPrice ?? item.price ?? 0
      const totalAmount = lineItems.reduce((s: number, item: any) => s + unitPriceOf(item) * (item.quantity ?? 1), 0)

      const { invoice: finalizedInvoice } = await createStripeInvoiceForOrder({
        stripe,
        stripeCustomerId,
        daysUntilDue: 30,
        paymentConfigId: paymentConfig.id,
        description: proposal.name,
        invoiceMetadata: { orcaclub_package_id: packageId },
        lines: lineItems.map((item: any) => ({
          description: item.name,
          amount: unitPriceOf(item) * (item.quantity ?? 1),
        })),
      })
      const orderNumber = finalizedInvoice.number ?? finalizedInvoice.id

      // voidOnFailure closes the worst gap in this file: this branch finalized a
      // payable Stripe invoice and, if the order write failed, the outer catch only
      // logged — leaving the client billed with no order and no way for the
      // invoice.paid webhook (which resolves on stripeInvoiceId) to ever reconcile it.
      const order = await commitOrder(
        payload,
        {
          orderNumber,
          clientAccountId,
          packageRef: packageId,
          invoiceType: 'full',
          amount: totalAmount,
          stripeCustomerId,
          stripeInvoiceId: finalizedInvoice.id,
          stripeInvoiceUrl: finalizedInvoice.hosted_invoice_url,
          paymentConfigId: paymentConfig.id,
          paymentConfigName: paymentConfig.name,
          lineItems: lineItems.map((item: any) => ({
            title: item.name,
            description: item.description ?? undefined,
            quantity: item.quantity ?? 1,
            price: unitPriceOf(item),
            isRecurring: item.isRecurring ?? false,
          })),
        },
        {
          logLabel: 'acceptPackage',
          voidOnFailure: { stripe, invoiceId: finalizedInvoice.id as string },
          failureMessage:
            'This package could not be accepted, so it was not billed. ' +
            'The Stripe invoice has been voided and nothing was charged — please try again.',
        },
      )

      if (finalizedInvoice.hosted_invoice_url) invoiceUrls.push(finalizedInvoice.hosted_invoice_url)

      await deliverInvoiceEmail('acceptPackage', async () => {
        const clientUsername = await getClientUsername(payload, clientAccountId)
        const proposalPrintUrl = clientUsername
          ? `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
          : undefined
        await sendGenericInvoiceEmail(payload, order.id, user.id, proposalPrintUrl)
      })
    }

    // Mark as accepted
    await payload.update({
      collection: 'packages',
      id: packageId,
      data: { status: 'accepted' } as any,
    })

    revalidatePath(`/u/${user.username}`)
    return { success: true, invoiceUrls }
  } catch (error) {
    console.error('[acceptPackage]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to accept package' }
  }
}

/** Client emails the package proposal to their own account email. */
export async function emailPackageToSelf(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role !== 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const proposal = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!proposal || proposal.type !== 'proposal') return { success: false, error: 'Package not found' }

    // Verify ownership
    const proposalClientId = typeof proposal.clientAccount === 'string'
      ? proposal.clientAccount
      : (proposal.clientAccount as any)?.id
    const userClientId = typeof user.clientAccount === 'string'
      ? user.clientAccount
      : (user.clientAccount as any)?.id
    if (proposalClientId !== userClientId) return { success: false, error: 'Not authorized' }

    const clientAccount = proposal.clientAccount as any
    const email = clientAccount?.email
    if (!email) return { success: false, error: 'No email address on file' }

    // Build totals from line items. Add-ons are quoted separately and never summed —
    // the total has to match what the client is actually being asked to buy.
    const allLineItems = (proposal.lineItems ?? []) as any[]
    const lineItems = allLineItems.filter((li: any) => !li.isAddOn)
    const addOns = allLineItems.filter((li: any) => li.isAddOn)
    let totalOneTime = 0, totalMonthly = 0, totalAnnual = 0
    for (const item of lineItems) {
      const total = (item.adjustedPrice ?? item.price ?? 0) * (item.quantity ?? 1)
      if (item.isRecurring) {
        if (item.recurringInterval === 'year') totalAnnual += total
        else totalMonthly += total
      } else {
        totalOneTime += total
      }
    }

    const clientUsername = await getClientUsername(payload, userClientId)
    const proposalPrintUrl = clientUsername
      ? `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
      : undefined

    const result = await sendProposalEmailToAddresses(payload, {
      recipientName: clientAccount?.name ?? undefined,
      recipientEmail: email,
      packageName: proposal.name,
      packageDescription: (proposal as any).description ?? undefined,
      coverMessage: (proposal as any).coverMessage ?? undefined,
      lineItems: lineItems.map((item: any) => ({
        name: item.name,
        description: item.description || undefined,
        price: item.adjustedPrice ?? item.price ?? 0,
        quantity: item.quantity ?? 1,
        isRecurring: item.isRecurring ?? false,
        recurringInterval: item.recurringInterval ?? undefined,
      })),
      addOns: addOns.map((item: any) => ({
        name: item.name,
        description: item.description || undefined,
        price: item.adjustedPrice ?? item.price ?? 0,
        quantity: item.quantity ?? 1,
        isRecurring: item.isRecurring ?? false,
        recurringInterval: item.recurringInterval ?? undefined,
      })),
      totalOneTime,
      totalMonthly,
      totalAnnual,
      paymentSchedule: ((proposal as any).paymentSchedule ?? []).map((e: any) => ({
        label: e.label,
        amount: e.amount,
        dueDate: e.dueDate ?? null,
      })),
      proposalPrintUrl,
    }, [email])

    if (!result.success) {
      return { success: false, error: result.errors[0] ?? 'Failed to send email' }
    }
    return { success: true }
  } catch (error) {
    console.error('[emailPackageToSelf]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to send email' }
  }
}


/**
 * Return a package's client account bill-to details, flattened for the email
 * sender's override form (empty strings when a field is unset). Staff only.
 */
export async function getPackageBillTo(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false as const, error: 'Unauthorized' }

    const payload = await getPayload({ config })
    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg) return { success: false as const, error: 'Package not found' }

    const c = pkg.clientAccount && typeof pkg.clientAccount === 'object' ? (pkg.clientAccount as any) : null
    const addr = c?.address ?? {}
    return {
      success: true as const,
      billTo: {
        name: c?.name ?? '',
        company: c?.company ?? '',
        email: c?.email ?? '',
        phone: c?.phone ?? '',
        line1: addr.line1 ?? '',
        line2: addr.line2 ?? '',
        city: addr.city ?? '',
        state: addr.state ?? '',
        zip: addr.zip ?? '',
      },
    }
  } catch (error) {
    console.error('[getPackageBillTo]', error)
    return { success: false as const, error: error instanceof Error ? error.message : 'Failed' }
  }
}

export async function sendProposalEmail(
  packageId: string,
  emails: string[],
  sendAs: 'proposal' | 'invoice' | 'sow' = 'proposal',
  billTo?: BillToOverride | null,
  /**
   * The Scope of Work as the editor currently holds it. Passed so the PDF that
   * goes out is the one staff previewed, including edits they have not saved to
   * the document yet. Omitted, the linked document (or the package) is used.
   */
  sowData?: Partial<SowFormData> | null,
) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const validEmails = emails.map(e => e.trim()).filter(e => e.includes('@'))
    if (validEmails.length === 0) return { success: false, error: 'No valid email addresses provided' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg) return { success: false, error: 'Package not found' }

    // Add-ons are quoted separately (their own block in the email and PDF) and are
    // never summed into the total — an option the client has not taken is not a charge.
    const allLineItems = (pkg.lineItems ?? []) as any[]
    const lineItems = allLineItems.filter((li: any) => !li.isAddOn)
    const addOns = allLineItems.filter((li: any) => li.isAddOn)
    let totalOneTime = 0, totalMonthly = 0, totalAnnual = 0
    for (const item of lineItems) {
      const total = (item.adjustedPrice ?? item.price ?? 0) * (item.quantity ?? 1)
      if (item.isRecurring) {
        if (item.recurringInterval === 'year') totalAnnual += total
        else totalMonthly += total
      } else {
        totalOneTime += total
      }
    }

    // Build proposal print URL using client username if available
    const clientAccount = pkg.clientAccount as any
    const clientAccountId = clientAccount
      ? (typeof clientAccount === 'string' ? clientAccount : clientAccount.id)
      : null
    let proposalPrintUrl: string | undefined
    if (clientAccountId) {
      const clientUsername = await getClientUsername(payload, clientAccountId)
      if (clientUsername) {
        proposalPrintUrl = `${APP_BASE}/u/${clientUsername}/packages/${packageId}/print`
      }
    }

    // Resolve the effective bill-to: the manual override wins only when it is
    // fully filled in; otherwise fall back to the client's saved account details.
    const bt = resolvePackageBillTo(pkg, billTo)
    const ref = packageRef(packageId)

    // Build the PDF attachment — non-blocking, the email still sends without it.
    // Same builder the Documents modal previews through, so what staff see is
    // byte-for-byte what the client receives.
    let attachments: EmailAttachment[] | undefined
    try {
      const sow = sendAs === 'sow'
        ? (sowData
            ? mergePackageSowData(packageToSowData(pkg), sowData)
            : await resolvePackageSowData(payload, pkg))
        : null
      const { bytes, filename } = await buildPackageDocumentPdf(pkg, sendAs, billTo, sow)
      attachments = [{
        filename,
        content: Buffer.from(bytes).toString('base64'),
        encoding: 'base64',
        contentType: 'application/pdf',
      }]
    } catch (err) {
      console.error('[sendProposalEmail] PDF generation failed — sending without attachment:', err)
    }

    if (sendAs === 'sow') {
      const sowResult = await sendSowToAddresses(payload, {
        packageName: pkg.name,
        recipientName: bt.name ?? undefined,
        recipientEmail: bt.email ?? validEmails[0],
      }, validEmails, attachments)

      // Stamp the linked document. This is the path staff actually send contracts
      // from, and it used to leave `documentStatus` on "draft" forever — the
      // tracking only fired from the Files tab.
      if ('sent' in sowResult && (sowResult as any).sent > 0) {
        const linkedSow = (pkg as any).sowDocument
        const sowFileId = typeof linkedSow === 'string'
          ? linkedSow
          : linkedSow?.id
            ? String(linkedSow.id)
            : null
        await markDocumentSent(payload, sowFileId)
        await promoteDraftToSent(payload, pkg)
      }

      return sowResult
    }

    if (sendAs === 'invoice') {
      // Straight invoice copy — no Order or Stripe invoice is created.
      const totalDue = totalOneTime > 0 ? totalOneTime : totalMonthly + totalAnnual
      const invoiceResult = await sendInvoiceCopyToAddresses(payload, {
        orderNumber: ref,
        customerName: bt.name ?? undefined,
        customerEmail: bt.email ?? validEmails[0],
        customerCompany: bt.company ?? undefined,
        customerPhone: bt.phone ?? undefined,
        customerAddress: bt.address ?? undefined,
        lineItems: lineItems.map((item: any) => ({
          title: item.name,
          description: item.description || undefined,
          quantity: item.quantity ?? 1,
          price: item.adjustedPrice ?? item.price ?? 0,
          isRecurring: item.isRecurring || undefined,
          recurringInterval: item.recurringInterval || undefined,
        })),
        totalAmount: totalDue,
        packageName: pkg.name,
        proposalPrintUrl,
      }, validEmails, attachments)
      if ((invoiceResult as any)?.sent > 0) await promoteDraftToSent(payload, pkg)
      return invoiceResult
    }

    const result = await sendProposalEmailToAddresses(payload, {
      packageName: pkg.name,
      packageDescription: pkg.description ?? undefined,
      coverMessage: (pkg as any).coverMessage ?? undefined,
      lineItems: lineItems.map((item: any) => ({
        name: item.name,
        description: item.description || undefined,
        price: item.adjustedPrice ?? item.price ?? 0,
        quantity: item.quantity ?? 1,
        isRecurring: item.isRecurring ?? false,
        recurringInterval: item.recurringInterval ?? 'month',
      })),
      addOns: addOns.map((item: any) => ({
        name: item.name,
        description: item.description || undefined,
        price: item.adjustedPrice ?? item.price ?? 0,
        quantity: item.quantity ?? 1,
        isRecurring: item.isRecurring ?? false,
        recurringInterval: item.recurringInterval ?? 'month',
      })),
      totalOneTime,
      totalMonthly,
      totalAnnual,
      paymentSchedule: ((pkg as any).paymentSchedule ?? []).map((e: any) => ({
        label: e.label,
        amount: e.amount,
        dueDate: e.dueDate ?? null,
      })),
      proposalPrintUrl,
      recipientEmail: validEmails[0],
    }, validEmails, attachments)

    if (result.sent > 0) await promoteDraftToSent(payload, pkg)
    return result
  } catch (error) {
    console.error('[sendProposalEmail]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to send proposal' }
  }
}

/** Creates pending Orders for any schedule entries that don't have an orderId yet, without modifying the schedule structure. */
export async function linkScheduleEntriesToOrders(packageId: string) {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    const pkg = await payload.findByID({ collection: 'packages', id: packageId, depth: 1 })
    if (!pkg || pkg.type !== 'proposal') return { success: false, error: 'Package proposal not found' }

    const schedule = ((pkg as any).paymentSchedule ?? []) as Array<{
      id: string; label: string; amount: number; dueDate?: string | null; orderId?: string | null
    }>

    const unlinked = schedule.filter(e => !e.orderId)
    if (unlinked.length === 0) return { success: true }

    const clientAccount = (pkg as any).clientAccount
    if (!clientAccount) return { success: false, error: 'No client account on this proposal' }
    const clientAccountId = typeof clientAccount === 'string' ? clientAccount : clientAccount.id

    const updatedSchedule = [...schedule]

    for (const entry of unlinked) {
      const orderNumber = await nextOrderNumber(payload)
      const invoiceType = resolveInvoiceType(entry)

      // No Stripe leg on this path — these are placeholder orders that back-fill
      // schedule entries, so there is nothing to void, only a row to verify.
      const order = await commitOrder(
        payload,
        {
          orderNumber,
          clientAccountId,
          packageRef: packageId,
          invoiceType,
          invoiceNote: entry.label,
          amount: entry.amount,
          lineItems: [{ title: entry.label, price: entry.amount, quantity: 1 }],
        },
        {
          logLabel: 'linkScheduleEntriesToOrders',
          failureMessage: `"${entry.label}" could not be linked to an order — please try again.`,
        },
      )

      const idx = updatedSchedule.findIndex(e => e.id === entry.id)
      if (idx !== -1) updatedSchedule[idx] = { ...updatedSchedule[idx], orderId: order.id }
    }

    await payload.update({
      collection: 'packages',
      id: packageId,
      data: { paymentSchedule: updatedSchedule } as any,
    })

    revalidatePath(`/u/${user.username}/clients`)
    return { success: true, created: unlinked.length }
  } catch (error) {
    console.error('[linkScheduleEntriesToOrders]', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to link schedule entries' }
  }
}
