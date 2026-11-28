import type { CollectionConfig } from 'payload'
import { createStripeCustomerHook } from '../hooks/createStripeCustomer'
import { syncClientAccountToUser } from '../hooks/syncClientAccountToUser'
import { clearClientAccountOnDelete } from '../hooks/clearClientAccountOnDelete'
import { MONEY_FIELD_ACCESS, CLIENT_ACCOUNT_MONEY, CLIENT_ACCOUNT_MCP_MONEY, rejectMcpMoneyWrites, rejectDeniedMoneyWrites } from '../access/mcpMoney'

const ClientAccounts: CollectionConfig = {
  slug: 'client-accounts',
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'email', 'stripeCustomerId', 'accountBalance', 'totalOrders', 'createdAt'],
    group: 'Clients',
  },
  hooks: {
    // 403 naming the money fields for MCP / non-admin access-checked writes (access/mcpMoney.ts).
    beforeOperation: [rejectDeniedMoneyWrites('client-accounts', CLIENT_ACCOUNT_MONEY)],
    beforeChange: [rejectMcpMoneyWrites('client-accounts', CLIENT_ACCOUNT_MCP_MONEY), createStripeCustomerHook],
    afterChange: [syncClientAccountToUser],
    afterDelete: [clearClientAccountOnDelete],
  },
  access: {
    read: ({ req: { user } }) => {
      // Public/unauthenticated cannot read
      if (!user) return false

      // Admins can read all
      if (user.role === 'admin') return true

      // Client users can only read their own account — and a client with no
      // linked account gets nothing (it used to fall through to "all").
      if (user.role === 'client') {
        const own = user.clientAccount
        const ownId = typeof own === 'object' && own !== null ? (own as { id?: string }).id : own
        if (!ownId) return false
        return {
          id: { equals: ownId },
        }
      }

      // Regular users can read all
      return true
    },
    create: ({ req: { user } }) => {
      // Only authenticated users can create
      if (!user) return false
      // Clients cannot create new accounts manually
      if (user.role === 'client') return false
      return true
    },
    update: ({ req: { user } }) => {
      if (!user) return false

      // Admins can update all
      if (user.role === 'admin') return true

      // Client users can only update their own account — and a client with no
      // linked account gets nothing (it used to fall through to "all").
      if (user.role === 'client') {
        const own = user.clientAccount
        const ownId = typeof own === 'object' && own !== null ? (own as { id?: string }).id : own
        if (!ownId) return false
        return {
          id: { equals: ownId },
        }
      }

      // Regular users can update all
      return true
    },
    delete: ({ req: { user } }) => {
      // Only admins can delete
      return user?.role === 'admin'
    },
  },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Details',
          description: 'Client account information and settings',
          fields: [
            // BASIC INFO
            {
              name: 'name',
              type: 'text',
              required: true,
              admin: {
                description: 'Client full name',
              },
            },
            {
              name: 'email',
              type: 'email',
              unique: true,
              index: true,
              admin: {
                description: 'Client email address',
              },
            },
            {
              name: 'firstName',
              type: 'text',
              required: true,
              admin: {
                description: 'Client first name',
              },
            },
            {
              name: 'lastName',
              type: 'text',
              required: true,
              admin: {
                description: 'Client last name',
              },
            },
            {
              name: 'company',
              type: 'text',
              admin: {
                description: 'Client company name',
              },
            },
            {
              name: 'phone',
              type: 'text',
              admin: { description: 'Client phone number' },
            },
            {
              name: 'address',
              type: 'group',
              admin: { description: 'Client billing address', hideGutter: true },
              fields: [
                { name: 'line1', type: 'text', admin: { description: 'Street address' } },
                { name: 'line2', type: 'text', admin: { description: 'Suite, unit, etc. (optional)' } },
                {
                  type: 'row',
                  fields: [
                    { name: 'city',  type: 'text', admin: { width: '40%', description: 'City' } },
                    { name: 'state', type: 'text', admin: { width: '30%', description: 'State' } },
                    { name: 'zip',   type: 'text', admin: { width: '30%', description: 'ZIP' } },
                  ],
                },
                { name: 'country', type: 'text', defaultValue: 'United States', admin: { description: 'Country' } },
              ],
            },

            // LEGACY: Shopify integration removed (Nov 2026). Field kept so existing
            // values and the unique index stay as they are; nothing writes it anymore.
            {
              name: 'shopifyCustomerId',
              type: 'text',
              unique: true,
              index: true,
              admin: {
                description: 'Legacy Shopify customer GID. The Shopify integration was removed; no longer written.',
                position: 'sidebar',
                readOnly: true,
              },
            },

            // STRIPE INTEGRATION
            {
              name: 'stripeCustomerId',
              // Money: admin with a normal login only; never via MCP (access/mcpMoney.ts).
              access: MONEY_FIELD_ACCESS,
              type: 'text',
              unique: true,
              index: true,
              admin: {
                description: 'Stripe customer ID (e.g., cus_xxxxx) - auto-created on first Stripe order',
                position: 'sidebar',
              },
            },
            {
              name: 'defaultPaymentConfig',
              type: 'text',
              admin: {
                description:
                  'Stripe payment method configuration (pmc_…) this client\'s invoices default to — ' +
                  'e.g. a card-enabled preset for a client who never pays by ACH. Leave empty to use ' +
                  'the account default. A per-invoice choice still overrides this.',
                position: 'sidebar',
              },
            },

            // FINANCIAL TRACKING (Auto-calculated via hooks)
            {
              name: 'accountBalance',
              type: 'number',
              defaultValue: 0,
              admin: {
                description: 'Outstanding balance from PENDING orders (what client owes) - auto-updated',
                readOnly: true,
                position: 'sidebar',
              },
            },
            {
              name: 'totalOrders',
              type: 'number',
              defaultValue: 0,
              admin: {
                description: 'Total number of ALL orders (all statuses) - auto-calculated',
                readOnly: true,
                position: 'sidebar',
              },
            },

            // RELATIONSHIP TO USER
            {
              name: 'assignedTo',
              type: 'relationship',
              relationTo: 'users',
              hasMany: true,
              index: true,
              admin: {
                description: 'Users responsible for this client account (team members)',
                position: 'sidebar',
              },
              hooks: {
                beforeValidate: [
                  async ({ value, req, operation }) => {
                    if (!value || (Array.isArray(value) && value.length === 0)) {
                      // A `user`-role staff member creating a client is assigned to it,
                      // so staff scoping doesn't hide their own new client from them.
                      if (operation === 'create' && req.user?.role === 'user' && req.user.id) {
                        return [req.user.id]
                      }
                      // Otherwise (admins, system creates) default to chance@orcaclub.pro
                      const defaultUser = await req.payload.find({
                        collection: 'users',
                        where: { email: { equals: 'chance@orcaclub.pro' } },
                        limit: 1,
                      })

                      return defaultUser.docs[0]?.id ? [defaultUser.docs[0].id] : []
                    }
                    return value
                  },
                ],
              },
            },

          ],
        },
        {
          label: 'Orders',
          description: 'All orders for this client account',
          fields: [
            {
              name: 'orders',
              type: 'join',
              collection: 'orders',
              on: 'clientAccount',
              admin: {
                allowCreate: false,
                description: 'Orders linked to this client account',
                defaultColumns: ['orderNumber', 'amount', 'status', 'createdAt'],
              },
            },
          ],
        },
        {
          label: 'Projects',
          description: 'Manage projects for this client',
          fields: [
            {
              name: 'projectsJoin',
              type: 'join',
              collection: 'projects',
              on: 'client',
              admin: {
                allowCreate: false,
                description: 'Projects linked to this client account',
                defaultColumns: ['name', 'status', 'startDate', 'projectedEndDate', 'budgetAmount'],
              },
            },
            {
              name: 'projects',
              type: 'array',
              labels: {
                singular: 'Project',
                plural: 'Projects',
              },
              admin: {
                initCollapsed: true,
                readOnly: true,
                description: '⚠️ DEPRECATED - Use Projects collection. This data will be migrated.',
              },
              fields: [
                {
                  type: 'row',
                  fields: [
                    {
                      name: 'name',
                      type: 'text',
                      required: true,
                      admin: {
                        description: 'Project name',
                        width: '60%',
                      },
                    },
                    {
                      name: 'status',
                      type: 'select',
                      required: true,
                      defaultValue: 'active',
                      options: [
                        { label: 'Active', value: 'active' },
                        { label: 'On Hold', value: 'on-hold' },
                        { label: 'Completed', value: 'completed' },
                        { label: 'Cancelled', value: 'cancelled' },
                      ],
                      admin: {
                        description: 'Project status',
                        width: '40%',
                      },
                    },
                  ],
                },
                {
                  name: 'description',
                  type: 'textarea',
                  admin: {
                    description: 'Project description and notes',
                  },
                },
                {
                  type: 'row',
                  fields: [
                    {
                      name: 'startDate',
                      type: 'date',
                      admin: {
                        description: 'Project start date',
                        width: '50%',
                      },
                    },
                    {
                      name: 'endDate',
                      type: 'date',
                      admin: {
                        description: 'Project end date',
                        width: '50%',
                      },
                    },
                  ],
                },
                {
                  name: 'budget',
                  type: 'number',
                  min: 0,
                  admin: {
                    description: 'Project budget (USD)',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

export default ClientAccounts
