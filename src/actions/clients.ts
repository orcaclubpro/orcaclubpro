'use server'

import { getCurrentUser } from '@/actions/auth'
import { getPayload, type Payload } from 'payload'
import config from '@payload-config'
import { getStripe } from '@/lib/stripe'
import { resolveStripeCustomer } from '@/lib/stripe/customers'
import { revalidatePath } from 'next/cache'
import crypto from 'crypto'
import { clientWelcome } from '@/lib/email/templates'
import { accountScopeWhere } from '@/lib/auth/staffScope'

/**
 * Create a new client account with Stripe customer, or update the Stripe ID
 * on an existing account if one already exists with the same email.
 *
 * Flow:
 * 1. Find or create a Stripe customer for the email (search-first pattern)
 * 2. If a ClientAccount already exists with that email → update its stripeCustomerId
 * 3. Otherwise → create a new ClientAccount with stripeCustomerId pre-set
 *
 * The createStripeCustomerHook on the collection will verify (not re-create)
 * the Stripe customer since stripeCustomerId is already populated.
 */
export async function createOrUpdateClientAccount({
  name,
  email,
  firstName,
  lastName,
  company,
}: {
  name: string
  email?: string
  firstName: string
  lastName: string
  company?: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot create accounts' }

    const payload = await getPayload({ config })

    // A `user`-role staff member is assigned to the clients they create — staff
    // scoping hides unassigned clients from them, so otherwise the new client
    // would vanish from their own list. Admins keep the collection default.
    const creatorAssignment = user.role === 'user' ? { assignedTo: [user.id] } : {}

    // If no email provided, create account without Stripe customer or user
    if (!email) {
      const newAccount = await payload.create({
        collection: 'client-accounts',
        data: { name, firstName, lastName, ...(company ? { company } : {}), ...creatorAssignment },
      })
      if (user.username) revalidatePath(`/u/${user.username}/clients`)
      return {
        success: true,
        id: newAccount.id,
        action: 'created' as const,
        message: 'Client account created.',
        emailSent: false,
      }
    }

    // Step 1: Find or create Stripe customer (search-first pattern)
    const { customerId: stripeCustomerId } = await resolveStripeCustomer({
      email,
      name,
      metadata: {
        created_via: 'orcaclub_dashboard',
        source: 'new_client_modal',
        created_at: new Date().toISOString(),
      },
    })

    // Step 2: Check if a ClientAccount already exists with this email
    const { docs: existingAccounts } = await payload.find({
      collection: 'client-accounts',
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
    })

    if (existingAccounts.length > 0) {
      // Update existing account's Stripe ID
      const existingAccount = existingAccounts[0]

      // D-3 (user decision 2026-11-27): a `user` who adds a client whose email
      // already exists under an account they are not assigned to is added to
      // that account's team. Recorded in the server log as an audit trail —
      // the activity collection has no kind for team changes, and adding one
      // would be a schema change.
      const currentAssignees = (existingAccount.assignedTo ?? [])
        .map((a: any) => (typeof a === 'object' && a ? String(a.id) : String(a)))
        .filter(Boolean)
      const selfAssign = user.role === 'user' && !currentAssignees.includes(String(user.id))

      await payload.update({
        collection: 'client-accounts',
        id: existingAccount.id,
        data: {
          stripeCustomerId,
          ...(selfAssign ? { assignedTo: [...currentAssignees, String(user.id)] } : {}),
        },
      })

      if (selfAssign) {
        payload.logger.warn(
          `[createOrUpdateClientAccount] auto-assigned user ${user.id} (${user.email}) to existing client account ${existingAccount.id} (${email}) — matched by email on create`,
        )
      }

      payload.logger.info(`[createOrUpdateClientAccount] Existing account updated — calling createClientUserAndSendWelcome for ${email}`)
      const emailSent = await createClientUserAndSendWelcome({
        payload,
        email,
        firstName,
        lastName,
        company,
      })

      if (user.username) revalidatePath(`/u/${user.username}/clients`)

      return {
        success: true,
        id: existingAccount.id,
        action: 'updated' as const,
        message: 'Existing client account found and linked to Stripe customer.',
        emailSent,
      }
    }

    // Step 3: Create new ClientAccount — hook will verify stripeCustomerId, not re-create
    const newAccount = await payload.create({
      collection: 'client-accounts',
      data: {
        name,
        email,
        firstName,
        lastName,
        ...(company ? { company } : {}),
        stripeCustomerId,
        ...creatorAssignment,
      },
    })

    payload.logger.info(`[createOrUpdateClientAccount] New account created — calling createClientUserAndSendWelcome for ${email}`)
    const emailSent = await createClientUserAndSendWelcome({
      payload,
      email,
      firstName,
      lastName,
      company,
    })

    if (user.username) revalidatePath(`/u/${user.username}/clients`)

    return {
      success: true,
      id: newAccount.id,
      action: 'created' as const,
      message: 'Client account created and linked to Stripe.',
      emailSent,
    }
  } catch (error) {
    console.error('[createOrUpdateClientAccount]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to create client account',
    }
  }
}

/**
 * Permanently delete a ClientAccount and its corresponding Stripe customer.
 * Stripe deletion is attempted first; if it fails (e.g. already deleted) we
 * log and continue so the Payload record is always cleaned up.
 */
export async function deleteClientAccount({ id }: { id: string }) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot delete accounts' }

    const payload = await getPayload({ config })

    // Fetch the account to retrieve the Stripe customer ID
    const account = await payload.findByID({
      collection: 'client-accounts',
      id,
      depth: 0,
    })

    // Remove from Stripe if connected
    if (account.stripeCustomerId) {
      try {
        const stripe = getStripe()
        await stripe.customers.del(account.stripeCustomerId)
      } catch (stripeErr) {
        console.error('[deleteClientAccount] Stripe customer deletion failed:', stripeErr)
      }
    }

    // Clear clientAccount reference on any linked users before deleting
    const { docs: linkedUsers } = await payload.find({
      collection: 'users',
      where: { clientAccount: { equals: id } },
      limit: 10,
      depth: 0,
    })

    if (linkedUsers.length > 0) {
      await Promise.all(
        linkedUsers.map((u) =>
          payload.update({
            collection: 'users',
            id: u.id,
            data: { clientAccount: null },
            context: { skipClientAccountSync: true, skipNameValidation: true },
            overrideAccess: true,
          })
        )
      )
    }

    // Remove from Payload
    await payload.delete({ collection: 'client-accounts', id })

    if (user.username) revalidatePath(`/u/${user.username}/clients`)

    return { success: true }
  } catch (error) {
    console.error('[deleteClientAccount]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to delete client account',
    }
  }
}

/**
 * Update editable fields on an existing ClientAccount.
 *
 * Email change side-effects (all automatic):
 *  - Stripe customer email updated via createStripeCustomerHook (beforeChange)
 *  - Linked User email updated via syncClientAccountToUser (afterChange)
 *  - If a client User already exists → welcome sequence sent to new address
 *  - If no client User exists yet → one is created and welcome sequence sent
 */
export async function updateClientAccount({
  id,
  name,
  firstName,
  lastName,
  company,
  email,
  phone,
  address,
  skipWelcomeEmail = false,
}: {
  id: string
  name: string
  firstName: string
  lastName: string
  company?: string
  email?: string
  phone?: string
  address?: {
    line1?: string
    line2?: string
    city?: string
    state?: string
    zip?: string
    country?: string
  }
  skipWelcomeEmail?: boolean
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot edit accounts' }

    const payload = await getPayload({ config })

    // Capture old email before the update so we can detect a change.
    const currentAccount = await payload.findByID({
      collection: 'client-accounts',
      id,
      depth: 0,
      overrideAccess: true,
    })
    const oldEmail = (currentAccount.email as string | null | undefined) ?? null

    await payload.update({
      collection: 'client-accounts',
      id,
      data: {
        name,
        firstName,
        lastName,
        ...(company !== undefined ? { company } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(address !== undefined ? { address } : {}),
      },
    })

    // If the email changed, handle the welcome sequence (unless explicitly skipped).
    // syncClientAccountToUser has already run synchronously inside payload.update(),
    // so any existing linked User already carries the new email at this point.
    if (email && email !== oldEmail && !skipWelcomeEmail) {
      setImmediate(async () => {
        try {
          // Check whether a client User is linked to this account.
          const { docs: linkedUsers } = await payload.find({
            collection: 'users',
            where: {
              and: [
                { clientAccount: { equals: id } },
                { role: { equals: 'client' } },
              ],
            },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          })

          if (linkedUsers.length === 0) {
            // No client user yet — create one and send welcome.
            payload.logger.info(
              `[updateClientAccount] No linked client user found for account ${id} — creating one for ${email}`
            )
            await createClientUserAndSendWelcome({
              payload,
              email,
              firstName,
              lastName,
              ...(company ? { company } : {}),
            })
          } else {
            // User exists and has the new email (synced by hook) — send welcome.
            payload.logger.info(
              `[updateClientAccount] Email changed → sending welcome to ${email}`
            )
            const baseUrl = process.env.NEXT_PUBLIC_SERVER_URL || 'https://orcaclub.pro'
            const setupToken = await payload.forgotPassword({
              collection: 'users',
              data: { email },
              disableEmail: true,
            })
            const setupUrl = `${baseUrl}/setup-account?token=${setupToken}`
            const { subject, html, text } = clientWelcome({ name: firstName || 'there', setupUrl })
            await payload.sendEmail({ to: email, subject, html, text })
            payload.logger.info(`[updateClientAccount] Welcome email sent to ${email}`)
          }
        } catch (err) {
          payload.logger.error(
            `[updateClientAccount] Failed to run welcome sequence for ${email}: ${err}`
          )
        }
      })
    }

    if (user.username) revalidatePath(`/u/${user.username}/clients`)

    return { success: true }
  } catch (error) {
    console.error('[updateClientAccount]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to update client account',
    }
  }
}

/**
 * Resend the welcome/setup email to a client account's primary email.
 * Generates a fresh password-setup token and sends the branded welcome email.
 */
export async function resendClientWelcomeEmail({ id }: { id: string }) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Permission denied' }

    const payload = await getPayload({ config })

    const account = await payload.findByID({
      collection: 'client-accounts',
      id,
      depth: 0,
      overrideAccess: true,
    })

    const email = account.email as string | null | undefined
    if (!email) {
      return { success: false, error: 'No email address on file for this client' }
    }

    const emailSent = await createClientUserAndSendWelcome({
      payload,
      email,
      firstName: (account.firstName as string | undefined) || '',
      lastName: (account.lastName as string | undefined) || '',
      company: (account.company as string | undefined) || undefined,
    })

    return emailSent
      ? { success: true }
      : { success: false, error: 'Failed to send email — check server logs' }
  } catch (error) {
    console.error('[resendClientWelcomeEmail]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to resend welcome email',
    }
  }
}

/**
 * Invite a user to a specific ClientAccount.
 * Creates (or updates) a role:'client' User, links them to the given clientAccountId,
 * and sends them a setup email. For use from the dashboard team management UI.
 */
export async function inviteClientUser({
  clientAccountId,
  email,
  firstName,
  lastName,
}: {
  clientAccountId: string
  email: string
  firstName: string
  lastName: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot invite users' }

    const payload = await getPayload({ config })

    const emailSent = await createClientUserAndSendWelcome({
      payload,
      email,
      firstName,
      lastName,
    })

    // Ensure the user is explicitly linked to this client account (in case the
    // auto-link by email pointed to a different account)
    const { docs: linkedUsers } = await payload.find({
      collection: 'users',
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
    })
    if (linkedUsers.length > 0 && linkedUsers[0].role === 'client') {
      await payload.update({
        collection: 'users',
        id: linkedUsers[0].id,
        data: { clientAccount: clientAccountId },
        context: { skipClientAccountSync: true, skipNameValidation: true },
        overrideAccess: true,
      })
    }

    if (user.username) revalidatePath(`/u/${user.username}/clients`)

    return { success: true, emailSent }
  } catch (error) {
    console.error('[inviteClientUser]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to invite user',
    }
  }
}

/**
 * Update the email address on a specific client-role User record.
 * The syncUserToClientAccount hook propagates the change to the linked ClientAccount.
 * Sends a new setup email to the updated address so the client can log in.
 */
export async function updateClientUserEmail({
  userId,
  email,
}: {
  userId: string
  email: string
}) {
  try {
    const currentUser = await getCurrentUser()
    if (!currentUser) return { success: false, error: 'Unauthorized' }
    if (currentUser.role === 'client') return { success: false, error: 'Permission denied' }

    const payload = await getPayload({ config })

    // Fetch user first so we have firstName for the email
    const targetUser = await payload.findByID({
      collection: 'users',
      id: userId,
      depth: 0,
      overrideAccess: true,
    })

    if (targetUser.role !== 'client') {
      return { success: false, error: 'Can only update email on client accounts' }
    }

    await payload.update({
      collection: 'users',
      id: userId,
      data: { email },
      overrideAccess: true,
      context: { skipClientWelcomeEmail: true },
    })

    // Non-blocking: send setup email to the new address
    setImmediate(async () => {
      try {
        const baseUrl = process.env.NEXT_PUBLIC_SERVER_URL || 'https://orcaclub.pro'
        const setupToken = await payload.forgotPassword({
          collection: 'users',
          data: { email },
          disableEmail: true,
        })
        const setupUrl = `${baseUrl}/setup-account?token=${setupToken}`
        const { subject, html, text } = clientWelcome({
          name: targetUser.firstName || 'there',
          setupUrl,
        })
        await payload.sendEmail({ to: email, subject, html, text })
        payload.logger.info(`[updateClientUserEmail] Setup email sent to new address: ${email}`)
      } catch (err) {
        payload.logger.error(`[updateClientUserEmail] Failed to send setup email to ${email}: ${err}`)
      }
    })

    if (currentUser.username) revalidatePath(`/u/${currentUser.username}/clients`)

    return { success: true }
  } catch (error) {
    console.error('[updateClientUserEmail]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to update email',
    }
  }
}

/**
 * Creates or updates a role:'client' User for the given email, ensures their
 * clientAccount reference is set, then sends a welcome/setup email.
 * Returns true if the email was sent, false otherwise.
 * Non-blocking: email failure is caught and logged, never thrown.
 */
async function createClientUserAndSendWelcome({
  payload,
  email,
  firstName,
  lastName,
  company,
}: {
  payload: Payload
  email: string
  firstName: string
  lastName: string
  company?: string
}): Promise<boolean> {
  payload.logger.info(`[Welcome] Checking for existing user: ${email}`)

  // Resolve the ClientAccount ID for this email — needed to (re-)link the User
  const { docs: accountDocs } = await payload.find({
    collection: 'client-accounts',
    where: { email: { equals: email } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  const clientAccountId = accountDocs[0]?.id ? String(accountDocs[0].id) : undefined

  const { docs: existingUsers } = await payload.find({
    collection: 'users',
    where: { email: { equals: email } },
    limit: 1,
    depth: 0,
  })

  let userId: string

  if (existingUsers.length > 0) {
    const existingUser = existingUsers[0]
    userId = String(existingUser.id)

    // Don't touch admin/staff accounts
    if (existingUser.role !== 'client') {
      payload.logger.warn(
        `[Welcome] User ${email} exists with role '${existingUser.role}' — skipping welcome email`
      )
      return false
    }

    // Update profile fields and re-link to ClientAccount in case the reference
    // was lost (e.g. the ClientAccount was deleted and re-created)
    await payload.update({
      collection: 'users',
      id: userId,
      data: {
        firstName,
        lastName,
        ...(company ? { company } : {}),
        ...(clientAccountId ? { clientAccount: clientAccountId } : {}),
      },
      context: { skipClientAccountSync: true, skipNameValidation: true },
      overrideAccess: true,
    })

    payload.logger.info(
      `[Welcome] Client user updated (id: ${userId})${clientAccountId ? `, linked to account ${clientAccountId}` : ''}`
    )
  } else {
    payload.logger.info(`[Welcome] No existing user — creating client user for ${email}`)

    // Create client User — createClientAccountHook (beforeChange) will auto-link
    // to the existing ClientAccount by email match
    const tempPassword = crypto.randomBytes(32).toString('hex')

    const newUser = await payload.create({
      collection: 'users',
      data: {
        email,
        firstName,
        lastName,
        ...(company ? { company } : {}),
        role: 'client',
        password: tempPassword,
      },
      // Prevent sendClientWelcomeEmailHook from firing — we send the email
      // directly below with the correct setup token and URL.
      context: { skipClientWelcomeEmail: true, skipNameValidation: true },
    })

    userId = String(newUser.id)
    payload.logger.info(`[Welcome] User created: ${userId}`)
  }

  payload.logger.info(`[Welcome] Generating setup token for user ${userId}`)

  // Use payload.forgotPassword() so the token is stored correctly (Payload hashes
  // it internally). Manual writes to resetPasswordToken don't work with
  // payload.resetPassword() which validates against the hashed value.
  const setupToken = await payload.forgotPassword({
    collection: 'users',
    data: { email },
    disableEmail: true, // We send our own branded welcome email below
  })

  payload.logger.info(`[Welcome] Token generated — sending welcome email to ${email}`)

  const baseUrl = process.env.NEXT_PUBLIC_SERVER_URL || 'https://orcaclub.pro'
  const setupUrl = `${baseUrl}/setup-account?token=${setupToken}`
  const { subject, html, text } = clientWelcome({ name: firstName, setupUrl })

  try {
    await payload.sendEmail({ to: email, subject, html, text })
    payload.logger.info(`[Welcome] Email sent successfully to ${email}`)
    return true
  } catch (err) {
    payload.logger.error(`[Welcome] Email send failed for ${email}: ${err}`)
    return false
  }
}

/**
 * Unlink a client-role user from a ClientAccount by clearing their clientAccount reference.
 * The user record remains intact — they just lose portal access to this account.
 */
export async function removeClientUser({ userId }: { userId: string }) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Permission denied' }

    const payload = await getPayload({ config })

    await payload.update({
      collection: 'users',
      id: userId,
      data: { clientAccount: null },
      context: { skipClientAccountSync: true, skipNameValidation: true },
      overrideAccess: true,
    })

    if (user.username) revalidatePath(`/u/${user.username}/clients`)

    return { success: true }
  } catch (error) {
    console.error('[removeClientUser]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to remove client user',
    }
  }
}

/**
 * Remove a staff user from a ClientAccount's assignedTo list.
 * Used by the client edit modal's Team section.
 */
export async function removeUserFromClientTeam({
  clientAccountId,
  userId,
}: {
  clientAccountId: string
  userId: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Permission denied' }

    const payload = await getPayload({ config })

    const account = await payload.findByID({
      collection: 'client-accounts',
      id: clientAccountId,
      depth: 0,
      overrideAccess: true,
    })

    const currentAssigned = Array.isArray(account.assignedTo)
      ? (account.assignedTo as any[]).map((u: any) => (typeof u === 'string' ? u : u.id))
      : []

    const updated = currentAssigned.filter((id: string) => id !== userId)

    await payload.update({
      collection: 'client-accounts',
      id: clientAccountId,
      data: { assignedTo: updated },
      overrideAccess: true,
    })

    if (user.username) revalidatePath(`/u/${user.username}/clients`)

    return { success: true }
  } catch (error) {
    console.error('[removeUserFromClientTeam]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to remove team member',
    }
  }
}

export async function getClientAccounts() {
  try {
    const user = await getCurrentUser()
    if (!user || user.role === 'client') return { success: false as const, accounts: [] }

    const payload = await getPayload({ config })
    // Admin / MCP: every account. `user`: only accounts they're assigned to.
    const scope = await accountScopeWhere(payload, user, 'id')
    const { docs } = await payload.find({
      collection: 'client-accounts',
      ...(scope ? { where: scope as any } : {}),
      depth: 0,
      sort: 'name',
      limit: 500,
      select: { name: true, email: true },
    })

    return {
      success: true as const,
      accounts: docs.map((a) => ({ id: a.id, name: a.name, email: a.email ?? '' })),
    }
  } catch (error) {
    console.error('[getClientAccounts]', error)
    return { success: false as const, accounts: [] }
  }
}
