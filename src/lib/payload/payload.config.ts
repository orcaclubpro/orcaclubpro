import sharp from 'sharp'
import { seoPlugin } from '@payloadcms/plugin-seo'
import { stripePlugin } from '@payloadcms/plugin-stripe'
// plugin-stripe (3.94) wraps webhook handlers in `waitUntil` from @vercel/functions,
// loaded with a runtime import the bundler can't see, so on Vercel the handlers keep
// running after the 200 instead of being frozen mid-write. This import (the package is
// in next.config serverExternalPackages) makes Next trace it into the server output.
import '@vercel/functions'
import {
  handleInvoicePaid,
  handleInvoicePaymentFailed,
  handleInvoiceVoided,
} from '@/lib/stripe/webhook-handlers'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import { buildConfig } from 'payload'
import type { CollectionConfig, CollectionBeforeValidateHook } from 'payload'
import { fileURLToPath } from 'node:url'
import path from 'path'
import { revalidatePath } from 'next/cache'
import { revalidateHomepage, revalidateHomepageOnDelete, createMultiPathRevalidate, createMultiPathRevalidateOnDelete } from './hooks/revalidate'
import { sendTwoFactorEmailHook } from './hooks/sendTwoFactorEmail'
import { beforeLoginHook } from './hooks/beforeLogin'
import { createClientAccountHook } from './hooks/createClientAccount'
import { syncUserToClientAccount } from './hooks/syncUserToClientAccount'
import { sendClientWelcomeEmailHook } from './hooks/sendClientWelcomeEmail'
import ClientAccounts from './collections/ClientAccounts'
import Orders from './collections/Orders'
import { WebhookEvents } from './collections/WebhookEvents'
import { Clients } from './collections/Clients'
import Projects from './collections/Projects'
import { Tasks } from './collections/Tasks'
import Sprints from './collections/Sprints'
import Files from './collections/Files'
import Packages from './collections/Packages'
import ServiceItems from './collections/ServiceItems'
import Retainers from './collections/Retainers'
import RetainerTimeEntries from './collections/RetainerTimeEntries'
import PackageWorkEntries from './collections/PackageWorkEntries'
import Credentials from './collections/Credentials'
import { Timelines } from './collections/Timelines'
import Solutions from './collections/Solutions'
import { Pages } from './collections/Pages'
import { Activity } from './collections/Activity'
import { OAuthGrants } from './collections/OAuthGrants'
import { oauthAccessTokenStrategy } from '@/lib/oauth/strategy'
import { withActivityLogging } from './utils/emailActivityAdapter'
import { anyone, authenticated, authenticatedOrPublished, adminOnly, adminOrSelf, canAccessAdmin } from './access'
import { themeSelectOptions, DEFAULT_THEME, isThemeId } from '@/app/(spaces)/themes'

// Helper function to format strings as URL-friendly slugs
const formatSlug = (val: string): string =>
  val
    .replace(/ /g, '-')
    .replace(/[^\w-]+/g, '')
    .toLowerCase()

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

// Media collection for uploads (logos, images, etc.)
const Media: CollectionConfig = {
  slug: 'media',
  upload: {
    staticDir: 'public/media',
    imageSizes: [
      {
        name: 'thumbnail',
        width: 400,
        height: 300,
        position: 'centre',
      },
      {
        name: 'card',
        width: 768,
        height: 768,
        position: 'centre',
      },
      {
        name: 'logo',
        width: 200,
        height: 200,
        position: 'centre',
      },
    ],
    adminThumbnail: 'thumbnail',
    mimeTypes: ['image/*', 'application/pdf'],
  },
  access: {
    read: anyone,
    create: authenticated,
    update: authenticated,
    delete: authenticated,
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
      admin: {
        description: 'Alt text for accessibility',
      },
    },
  ],
}

// Leads collection - stores booking/consultation requests
const Leads: CollectionConfig = {
  slug: 'leads',
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'email', 'service', 'preferredDate', 'status', 'createdAt'],
    group: 'Content',
    description: 'Consultation booking requests from the website',
  },
  access: {
    read: authenticated,
    create: anyone, // Public contact/booking forms create leads
    update: authenticated,
    delete: adminOnly,
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      admin: {
        description: 'Customer full name',
      },
    },
    {
      name: 'email',
      type: 'email',
      required: true,
      admin: {
        description: 'Customer email address',
      },
    },
    {
      name: 'phone',
      type: 'text',
      admin: {
        description: 'Customer phone number (optional)',
      },
    },
    {
      name: 'company',
      type: 'text',
      admin: {
        description: 'Customer company name (optional)',
      },
    },
    {
      name: 'service',
      type: 'select',
      required: true,
      options: [
        { label: 'Web Design', value: 'web-design' },
        { label: 'AI & Automation', value: 'ai-automation' },
        { label: 'Custom Software Development', value: 'custom-software' },
        { label: 'SEO Services', value: 'seo-services' },
        { label: 'Consulting', value: 'consulting' },
        { label: 'Other', value: 'other' },
      ],
      admin: {
        description: 'Service the customer is interested in',
      },
    },
    {
      name: 'message',
      type: 'textarea',
      required: true,
      admin: {
        description: 'Project details and customer message',
      },
    },
    {
      name: 'preferredDate',
      type: 'date',
      required: false, // Optional - only for booking consultations
      admin: {
        description: 'Customer preferred consultation date (optional - for bookings only)',
      },
    },
    {
      name: 'preferredTime',
      type: 'text',
      required: false, // Optional - only for booking consultations
      admin: {
        description: 'Customer preferred time (ISO 8601 format, optional - for bookings only)',
      },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'new',
      options: [
        { label: 'New', value: 'new' },
        { label: 'Contacted', value: 'contacted' },
        { label: 'Scheduled', value: 'scheduled' },
        { label: 'Completed', value: 'completed' },
        { label: 'Cancelled', value: 'cancelled' },
      ],
      // SECURITY: public form submissions must not be able to set status
      access: {
        create: ({ req: { user } }) => Boolean(user),
        update: ({ req: { user } }) => Boolean(user),
      },
      admin: {
        description: 'Lead status for tracking',
        position: 'sidebar',
      },
    },
    {
      name: 'emailSent',
      type: 'checkbox',
      defaultValue: false,
      // SECURITY: internal tracking field — not writable by public
      access: {
        create: ({ req: { user } }) => Boolean(user),
        update: ({ req: { user } }) => Boolean(user),
      },
      admin: {
        description: 'Whether confirmation email was sent',
        position: 'sidebar',
      },
    },
    {
      name: 'calendarCreated',
      type: 'checkbox',
      defaultValue: false,
      // SECURITY: internal tracking field — not writable by public
      access: {
        create: ({ req: { user } }) => Boolean(user),
        update: ({ req: { user } }) => Boolean(user),
      },
      admin: {
        description: 'Whether calendar event was created',
        position: 'sidebar',
      },
    },
    {
      name: 'calendarEventLink',
      type: 'text',
      // SECURITY: internal tracking field — not writable by public
      access: {
        create: ({ req: { user } }) => Boolean(user),
        update: ({ req: { user } }) => Boolean(user),
      },
      admin: {
        description: 'Google Calendar event link',
        position: 'sidebar',
      },
    },
    {
      name: 'notes',
      type: 'textarea',
      // SECURITY: internal staff field — not writable by public
      access: {
        create: ({ req: { user } }) => Boolean(user),
        update: ({ req: { user } }) => Boolean(user),
      },
      admin: {
        description: 'Internal notes about this lead',
      },
    },
    {
      name: 'shopifyCustomerId',
      type: 'text',
      // LEGACY: Shopify integration removed (Nov 2026); nothing writes this anymore.
      access: {
        create: () => false,
        update: () => false,
      },
      admin: {
        description: 'Legacy Shopify customer ID. The Shopify integration was removed; no longer written.',
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'shopifyPasswordGenerated',
      type: 'checkbox',
      defaultValue: false,
      // LEGACY: Shopify integration removed (Nov 2026); nothing writes this anymore.
      access: {
        create: () => false,
        update: () => false,
      },
      admin: {
        description: 'Legacy flag from the removed Shopify integration. No longer written.',
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'convertToClient',
      type: 'ui',
      admin: {
        position: 'sidebar',
        components: {
          Field: '@/components/payload/ConvertToClientButton',
        },
      },
    },
  ],
}

// Categories collection - taxonomy for blog posts
const Categories: CollectionConfig = {
  slug: 'categories',
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'slug'],
    group: 'Blog',
  },
  access: {
    read: anyone,
    create: authenticated,
    update: authenticated,
    delete: authenticated,
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      index: true,
      admin: {
        description: 'Category name',
      },
    },
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: {
        position: 'sidebar',
        description: 'URL-friendly identifier (auto-generated from name)',
      },
      hooks: {
        beforeValidate: [
          ({ value, data }) => {
            if (typeof value === 'string') {
              return formatSlug(value)
            }
            if (data?.name) {
              return formatSlug(data.name as string)
            }
            return value
          },
        ],
      },
    },
    {
      name: 'description',
      type: 'textarea',
      admin: {
        description: 'Brief description of this category',
      },
    },
  ],
}

// Tags collection - flexible keywords for blog posts
const Tags: CollectionConfig = {
  slug: 'tags',
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'slug'],
    group: 'Blog',
  },
  access: {
    read: anyone,
    create: authenticated,
    update: authenticated,
    delete: authenticated,
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: {
        description: 'Tag name',
      },
    },
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: {
        position: 'sidebar',
        description: 'URL-friendly identifier (auto-generated from name)',
      },
      hooks: {
        beforeValidate: [
          ({ value, data }) => {
            if (typeof value === 'string') {
              return formatSlug(value)
            }
            if (data?.name) {
              return formatSlug(data.name as string)
            }
            return value
          },
        ],
      },
    },
  ],
}

// Posts collection - blog posts with drafts, versioning, and full content management
const Posts: CollectionConfig = {
  slug: 'posts',
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'author', 'category', '_status', 'publishedDate'],
    group: 'Blog',
  },
  access: {
    read: ({ req: { user } }) => {
      // Authenticated users see all posts (including drafts)
      if (user) return true

      // Public users only see published posts
      return {
        _status: {
          equals: 'published',
        },
      }
    },
    create: authenticated,
    update: authenticated,
    delete: authenticated,
  },
  versions: {
    drafts: {
      autosave: true,
      schedulePublish: true,
      validate: false, // Don't validate drafts - allows saving incomplete content
    },
    maxPerDoc: 50, // Keep last 50 versions per post
  },
  hooks: {
    afterChange: [
      // Revalidate blog listing pages
      createMultiPathRevalidate(['/', '/sonar']),
      // Revalidate individual post page
      async ({ doc, req: { payload, context } }) => {
        if (!context.disableRevalidate && doc.slug) {
          setImmediate(() => {
            try {
              payload.logger.info(`[Revalidation] Post page /sonar/${doc.slug} revalidated`)
              revalidatePath(`/sonar/${doc.slug}`, 'page')
            } catch (error) {
              payload.logger.error(`[Revalidation] Error revalidating post page: ${error}`)
            }
          })
        }
        return doc
      },
    ],
    afterDelete: [
      createMultiPathRevalidateOnDelete(['/', '/sonar']),
      // Revalidate deleted post page
      async ({ doc, req: { payload, context } }) => {
        if (!context.disableRevalidate && doc.slug) {
          setImmediate(() => {
            try {
              payload.logger.info(`[Revalidation] Deleted post page /sonar/${doc.slug} revalidated`)
              revalidatePath(`/sonar/${doc.slug}`, 'page')
            } catch (error) {
              payload.logger.error(`[Revalidation] Error revalidating deleted post: ${error}`)
            }
          })
        }
        return doc
      },
    ],
    beforeChange: [
      // Auto-set publishedDate when post is published
      ({ data, operation, originalDoc }) => {
        // Only set publishedDate if transitioning to published status and no date is set
        if (data._status === 'published' && !data.publishedDate) {
          data.publishedDate = new Date().toISOString()
        }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
      index: true,
      admin: {
        description: 'Post title',
      },
    },
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: {
        position: 'sidebar',
        description: 'URL-friendly identifier (auto-generated from title)',
      },
      hooks: {
        beforeValidate: [
          ({ value, data }) => {
            if (typeof value === 'string') {
              return formatSlug(value)
            }
            if (data?.title) {
              return formatSlug(data.title as string)
            }
            return value
          },
        ],
      },
    },
    {
      name: 'excerpt',
      type: 'textarea',
      maxLength: 200,
      admin: {
        description: 'Brief excerpt for SEO and previews (max 200 characters)',
      },
    },
    {
      name: 'content',
      type: 'richText',
      required: true,
      admin: {
        description: 'Main post content',
      },
    },
    {
      name: 'featuredImage',
      type: 'upload',
      relationTo: 'media' as any,
      filterOptions: {
        mimeType: { contains: 'image' },
      },
      admin: {
        description: 'Featured image for the post',
      },
    },
    {
      name: 'author',
      type: 'relationship',
      relationTo: 'users' as any,
      required: true,
      maxDepth: 2,
      admin: {
        description: 'Post author',
        position: 'sidebar',
      },
    },
    {
      name: 'category',
      type: 'relationship',
      relationTo: 'categories' as any,
      hasMany: false,
      admin: {
        description: 'Primary category for this post',
        position: 'sidebar',
      },
    },
    {
      name: 'tags',
      type: 'relationship',
      relationTo: 'tags' as any,
      hasMany: true,
      admin: {
        description: 'Tags for this post',
        position: 'sidebar',
      },
    },
    {
      name: 'publishedDate',
      type: 'date',
      admin: {
        description: 'Date when the post was published (auto-set on first publish)',
        position: 'sidebar',
        date: {
          pickerAppearance: 'dayAndTime',
        },
      },
    },
    {
      name: 'readTime',
      type: 'number',
      admin: {
        description: 'Estimated read time in minutes',
        position: 'sidebar',
      },
    },
  ],
}

// Self-heals a `dashboardTheme` that names a theme no longer in the registry
// (src/app/(spaces)/themes.ts). Themes get retired, but user rows keep the old
// id — and Payload re-validates the WHOLE document on every write, so a stale
// value makes any update to that user fail with "This field has an invalid
// selection." That is not cosmetic: `updateClientBalance` (orders afterChange)
// → `syncClientAccountToUser` (client-accounts afterChange) writes the user
// inside the shared Mongo transaction. Both hooks catch and log the error, but
// catching in JS does not un-abort an aborted Mongo transaction, so the whole
// order creation silently rolls back.
//
// This runs at the collection level (before field validation) and considers the
// EFFECTIVE value, not just the incoming one: on a partial update `data` holds
// only the changed fields, while the offending value lives on the stored doc.
// Writing DEFAULT_THEME into `data` both passes validation and repairs the row.
const coerceUnknownDashboardTheme: CollectionBeforeValidateHook = ({ data, originalDoc }) => {
  if (!data) return data

  const effective = data.dashboardTheme ?? originalDoc?.dashboardTheme

  // Leave undefined/null alone — the field is optional and has a defaultValue.
  if (effective === undefined || effective === null) return data

  if (!isThemeId(effective)) {
    data.dashboardTheme = DEFAULT_THEME
  }

  return data
}

// Users collection for authentication
const Users: CollectionConfig = {
  slug: 'users',
  auth: {
    // Email verification disabled - we use custom 2FA for admin users, clients don't need verification
    // verify: false, (commented out - this is the default)
    tokenExpiration: 60 * 60 * 24 * 30, // 30 days
    // API-key auth, used ONLY by the MCP server at /api/mcp (src/app/api/mcp/route.ts).
    // `payload.auth({ headers })` resolves an `Authorization: users API-Key <key>` header to
    // the owning user, which is what lets the existing cookie-auth server actions run
    // unchanged for an MCP caller. Keys are per-user, so a session carries exactly that
    // user's role and access — and the route rejects any non-staff key outright.
    //
    // ⚠ Enabling this adds Payload's `apiKey` field, whose `afterRead` hook calls
    // `payload.decrypt()` on the stored value (node_modules/payload/dist/auth/baseFields/
    // apiKey.js). A value that is not a valid Payload-encrypted string —
    // `{32 hex chars IV}{hex ciphertext}` — makes that hook throw ERR_CRYPTO_INVALID_IV on
    // EVERY read of that user, which breaks admin login and passkey verification. A NULL or
    // absent value is fine; the hook guards on `value ?`. So the rule is: provision keys only
    // via `scripts/mcp-api-key.mjs`, which writes the encrypted value and the
    // `HMAC-SHA1(payload.secret, key)` lookup index the way Payload expects.
    //
    // If it does break, the fix is a DATA change, not a deploy:
    //   node scripts/mcp-api-key.mjs --email <you> --clear --yes
    //
    // PAYLOAD_SECRET must be identical in every environment that reads a key — the lookup
    // index is an HMAC under it, so a mismatch fails auth with a bare 401 and no log line.
    useAPIKey: true,
    // OAuth access tokens for the MCP endpoint (claude.ai connectors, Claude Code). Runs
    // before the API-key and JWT strategies and only claims `Bearer oc_at_…` headers.
    // See src/lib/oauth/core.ts for the whole flow.
    strategies: [oauthAccessTokenStrategy],
    forgotPassword: {
      generateEmailSubject: () => 'Password Reset | ORCACLUB',
      generateEmailHTML: (args) => {
        // This custom template is handled by our API endpoint
        // But PayloadCMS requires a function here for the built-in endpoint
        const token = args?.token || ''
        const user = args?.user || { name: 'User' }
        const baseUrl = process.env.NEXT_PUBLIC_SERVER_URL || 'https://orcaclub.pro'
        const resetUrl = `${baseUrl}/reset-password?token=${token}`
        return `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2>Password Reset Request</h2>
            <p>Hello ${user.name},</p>
            <p>We received a request to reset your password. Click the link below to choose a new password:</p>
            <p><a href="${resetUrl}" style="color: #67e8f9;">Reset Password</a></p>
            <p>This link will expire in 1 hour.</p>
            <p>If you didn't request this, please ignore this email.</p>
            <p>Thanks,<br/>ORCACLUB Team</p>
          </div>
        `
      },
    },
  },
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['name', 'email', 'twoFactorVerified'],
  },
  access: {
    // Gate the Payload admin panel to admins only. Without this, Payload's default
    // grants /admin access to ANY authenticated user in this collection — including
    // role: 'user' and role: 'client'. Non-admins are confined to /u/[username].
    admin: canAccessAdmin,
    read: adminOrSelf,
    create: adminOnly,
    update: adminOrSelf,
    delete: adminOnly,
  },
  hooks: {
    beforeValidate: [coerceUnknownDashboardTheme],
    beforeChange: [createClientAccountHook], // Must run BEFORE afterChange
    afterChange: [sendTwoFactorEmailHook, syncUserToClientAccount, sendClientWelcomeEmailHook],
    beforeLogin: [beforeLoginHook],
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      admin: {
        condition: (data) => data.role !== 'client',
        description: 'User full name (not used for client role)',
      },
      hooks: {
        beforeValidate: [
          ({ value, data, originalDoc, req }) => {
            // Skip validation for internal operations that don't involve the name field
            // (e.g. setting a reset token on a user record)
            if (req?.context?.skipNameValidation) return value
            // Fall back to originalDoc.role when role isn't part of this update
            const effectiveRole = data?.role ?? originalDoc?.role
            if (effectiveRole !== 'client' && !value) {
              throw new Error('Name is required for admin and user roles')
            }
            return value
          },
        ],
      },
    },
    {
      name: 'title',
      type: 'text',
      admin: {
        condition: (data) => data.role !== 'client',
        description: 'Custom title shown to clients on team views (e.g. "Lead Developer", "UI Designer")',
      },
    },
    {
      name: 'role',
      type: 'select',
      required: true,
      defaultValue: 'user',
      // SECURITY: only admins may set/change a role. Without this, any user
      // (permitted to update their own record via adminOrSelf) could PATCH
      // themselves to role: 'admin'. Server-side hooks that assign roles run
      // with overrideAccess and are unaffected.
      access: {
        create: ({ req: { user } }) => user?.role === 'admin',
        update: ({ req: { user } }) => user?.role === 'admin',
      },
      options: [
        {
          label: 'Admin',
          value: 'admin',
        },
        {
          label: 'User',
          value: 'user',
        },
        {
          label: 'Client',
          value: 'client',
        },
      ]
    },
    // Client-specific fields (shown only for client role)
    {
      name: 'firstName',
      type: 'text',
      admin: {
        condition: (data) => data.role === 'client',
        description: 'Client first name',
      },
      hooks: {
        beforeValidate: [
          ({ value, data }) => {
            // Make required for client role only
            if (data?.role === 'client' && !value) {
              throw new Error('First name is required for client users')
            }
            return value
          },
        ],
      },
    },
    {
      name: 'lastName',
      type: 'text',
      admin: {
        condition: (data) => data.role === 'client',
        description: 'Client last name',
      },
      hooks: {
        beforeValidate: [
          ({ value, data }) => {
            // Make required for client role only
            if (data?.role === 'client' && !value) {
              throw new Error('Last name is required for client users')
            }
            return value
          },
        ],
      },
    },
    {
      name: 'company',
      type: 'text',
      admin: {
        condition: (data) => data.role === 'client',
        description: 'Client company name',
      },
    },
    {
      name: 'username',
      type: 'text',
      unique: true,
      index: true,
      admin: {
        condition: () => true,
        description: 'Unique username for dashboard access (auto-generated)',
        readOnly: true,
        position: 'sidebar',
      },
      hooks: {
        beforeValidate: [
          async ({ value, data, req, operation }) => {
            // If username already exists and we're not changing relevant fields, keep it
            if (value && operation === 'update') return value

            // Generate username based on role
            if (data?.role === 'client') {
              // Generate from firstName + lastName, falling back to email prefix
              const firstName = data?.firstName || ''
              const lastName = data?.lastName || ''

              let baseUsername: string
              if (firstName && lastName) {
                baseUsername = `${firstName}${lastName}`.toLowerCase().replace(/[^a-z0-9]/g, '')
              } else if (data?.email) {
                baseUsername = (data.email as string).split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'client'
              } else {
                return value
              }

              // Check if username exists
              let username = baseUsername
              let counter = 1
              let isUnique = false

              while (!isUnique) {
                const existing = await req.payload.find({
                  collection: 'users',
                  where: {
                    username: { equals: username },
                  },
                  limit: 1,
                })

                if (existing.docs.length === 0) {
                  isUnique = true
                } else {
                  // If we're updating and found our own username, that's fine
                  if (operation === 'update' && existing.docs[0].id === data?.id) {
                    isUnique = true
                  } else {
                    // Add number suffix and try again
                    username = `${baseUsername}${counter}`
                    counter++
                }
              }
            }

              return username
            } else if (data?.role === 'admin' || data?.role === 'user') {
              // Generate from name field (e.g., "John Doe" -> "johndoe")
              const name = data?.name || ''
              if (!name) return value // Skip if no name

              let baseUsername = name
                .toLowerCase()
                .replace(/[^a-z0-9]/g, '')

              // Ensure uniqueness
              let username = baseUsername
              let counter = 1

              while (true) {
                const existing = await req.payload.find({
                  collection: 'users',
                  where: { username: { equals: username } },
                  limit: 1,
                })

                if (existing.docs.length === 0) break

                // If we're updating and found our own username, that's fine
                if (operation === 'update' && existing.docs[0].id === data?.id) break

                username = `${baseUsername}${counter}`
                counter++
              }

              return username
            }

            return value
          },
        ],
      },
    },
    {
      name: 'clientAccount',
      type: 'relationship',
      relationTo: 'client-accounts',
      hasMany: false,
      // SECURITY: the client-account linkage determines which tenant's data a
      // client can see. Only admins may change it; the auto-create hook runs
      // with overrideAccess and is unaffected.
      access: {
        create: ({ req: { user } }) => user?.role === 'admin',
        update: ({ req: { user } }) => user?.role === 'admin',
      },
      admin: {
        condition: (data) => data.role === 'client',
        description: 'Linked client account (auto-created on user creation)',
        readOnly: true,
        position: 'sidebar',
      },
    },
    {
      name: 'workspace',
      type: 'text',
      admin: {
        description: 'User workspace identifier',
        condition: (data) => data.role !== 'client',
      },
    },
    // 2FA fields (account verification) - hidden for client role
    {
      name: 'twoFactorCode',
      type: 'text',
      admin: {
        condition: (data) => data.role !== 'client',
        description: '6-digit 2FA verification code (account setup)',
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'twoFactorExpiry',
      type: 'date',
      admin: {
        condition: (data) => data.role !== 'client',
        description: 'Expiry time for 2FA code (account setup)',
        position: 'sidebar',
        readOnly: true,
        date: {
          pickerAppearance: 'dayAndTime',
        },
      },
    },
    {
      name: 'twoFactorVerified',
      type: 'checkbox',
      defaultValue: true, // Auto-verify all users (first user gets immediate access)
      admin: {
        condition: (data) => data.role !== 'client',
        description: 'Whether user has verified their account',
        position: 'sidebar',
      },
    },
    // Login 2FA fields - hidden for client role
    {
      name: 'loginTwoFactorCode',
      type: 'text',
      admin: {
        condition: (data) => data.role !== 'client',
        description: '6-digit login verification code',
        position: 'sidebar',
        readOnly: true,
      },
    },
    {
      name: 'loginTwoFactorExpiry',
      type: 'date',
      admin: {
        condition: (data) => data.role !== 'client',
        description: 'Expiry time for login code',
        position: 'sidebar',
        readOnly: true,
        date: {
          pickerAppearance: 'dayAndTime',
        },
      },
    },
    {
      name: 'showTips',
      type: 'checkbox',
      defaultValue: true,
      admin: {
        condition: (data) => data.role === 'client',
        description: 'Show the welcome tips banner in the client portal. Disabled when the client dismisses it.',
        position: 'sidebar',
      },
    },
    {
      name: 'dashboardTheme',
      type: 'select',
      // Options + default are generated from the theme registry
      // (src/app/(spaces)/themes.ts) — the single source of truth.
      defaultValue: DEFAULT_THEME,
      options: themeSelectOptions(),
      admin: {
        description: 'Dashboard color preset',
        position: 'sidebar',
      },
    },
    {
      name: 'passkeyCredentials',
      type: 'array',
      admin: {
        description: 'Registered WebAuthn passkeys for this user',
        condition: () => false, // hidden from admin UI — managed via API
      },
      fields: [
        { name: 'credentialID', type: 'text', required: true, index: true },
        { name: 'publicKey', type: 'text', required: true }, // base64url encoded COSE key
        { name: 'counter', type: 'number', required: true, defaultValue: 0 },
        { name: 'deviceName', type: 'text' },
        { name: 'transports', type: 'json' },
        { name: 'credentialDeviceType', type: 'text' }, // 'singleDevice' | 'multiDevice'
        { name: 'credentialBackedUp', type: 'checkbox', defaultValue: false },
        { name: 'registeredAt', type: 'date' },
      ],
    },
  ],
}



export default buildConfig({
  // If you'd like to use Rich Text, pass your editor here
  editor: lexicalEditor(),

  // Define and configure your collections in this array
  collections: [Media, Clients, Leads, Categories, Tags, Posts, Solutions, Pages, Users, ClientAccounts, Orders, Packages, PackageWorkEntries, ServiceItems, Retainers, RetainerTimeEntries, WebhookEvents, Projects, Tasks, Sprints, Files, Credentials, Timelines, Activity, OAuthGrants],

  // Your Payload secret - should be a complex and secure string, unguessable
  secret: (() => {
    if (!process.env.PAYLOAD_SECRET) {
      throw new Error(
        'PAYLOAD_SECRET environment variable is required — refusing to start with an insecure fallback secret',
      )
    }
    return process.env.PAYLOAD_SECRET
  })(),
  // Using MongoDB adapter
  // Using MongoDB adapter. No fallback: an unset DATABASE_URI used to fall through
  // to a hardcoded production URI, so any local run without it wrote to prod.
  db: mongooseAdapter({
    url: (() => {
      if (!process.env.DATABASE_URI) {
        throw new Error(
          'DATABASE_URI environment variable is required — refusing to start without an explicit database',
        )
      }
      return process.env.DATABASE_URI
    })(),
  }),
  // Email configuration using Gmail SMTP via nodemailer
  //
  // SENDER ADDRESS: SMTP_USER must equal EMAIL_FROM.
  // Gmail rewrites the From header to the authenticated user, so we authenticate
  // directly as carbon@orcaclub.pro (the desired sender). Set the app password
  // in SMTP_PASS — see .env.example for setup steps.
  //
  // withActivityLogging wraps the adapter so every payload.sendEmail() lands in
  // the `activity` feed — one choke point instead of ~30 instrumented call
  // sites. It is transparent: it awaits the real send and returns its result.
  email: withActivityLogging(nodemailerAdapter({
    defaultFromAddress: process.env.EMAIL_FROM || 'carbon@orcaclub.pro',
    defaultFromName: process.env.EMAIL_FROM_NAME || 'ORCACLUB',
    transportOptions: {
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: false, // Use TLS
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    },
  })),
  // TypeScript configuration
  typescript: {
    outputFile: './src/types/payload-types.ts',
  },
  // Admin panel customization - ORCACLUB Branding
  admin: {
    importMap: {
      baseDir: path.resolve(dirname, '../../'),
    },
    components: {
      // Custom branding graphics
      graphics: {
        Logo: '@/components/payload/Logo',
        Icon: '@/components/payload/Icon',
      },
      // Custom login page elements
      beforeLogin: ['@/components/payload/BeforeLogin'],
      // Custom admin actions (floating action button)
      actions: ['@/components/payload/actions/CreateOrderButton'],
      // Nav links injected after the built-in Payload nav links
      afterNavLinks: ['@/components/payload/timelines/TimelinesNavLink'],
      // Custom views
      views: {
        order: {
          Component: '@/components/payload/order-creation/OrderCreationView#OrderCreationView',
          path: '/order',
        },
        timelinesBuilder: {
          Component: '@/components/payload/timelines/TimelinesBuilderView#TimelinesBuilderView',
          path: '/timelines-builder',
        },
        login: {
          Component: '@/components/payload/CustomLogin',
        },
        account: {
          Component: '@/components/payload/CustomAccount',
        },
      },
    },
  },
  // If you want to resize images, crop, set focal point, etc.
  // make sure to install it and pass it to the config.
  // This is optional - if you don't need to do these things,
  // you don't need it!
  sharp,
  plugins: [
    seoPlugin({
      // 'pages' SEO fields are handled manually via the named 'meta' tab
      // in the Pages collection — so we only auto-inject for posts here.
      collections: ['posts'],
      uploadsCollection: 'media',
      generateTitle: ({ doc }: { doc: any }) => `ORCACLUB — ${doc?.title ?? ''}`,
      generateDescription: ({ doc }: { doc: any }) => doc?.excerpt ?? '',
      generateURL: ({ doc }: { doc: any }) =>
        doc?.slug ? `https://orcaclub.pro/sonar/${doc.slug}` : 'https://orcaclub.pro',
    }),
    stripePlugin({
      stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
      stripeWebhooksEndpointSecret: process.env.STRIPE_WEBHOOK_SECRET,
      webhooks: {
        'invoice.paid': (args) => handleInvoicePaid(args as any),
        'invoice.payment_failed': (args) => handleInvoicePaymentFailed(args as any),
        'invoice.voided': (args) => handleInvoiceVoided(args as any),
        'invoice.marked_uncollectible': (args) => handleInvoiceVoided(args as any),
      },
    }),
  ],
})
