import { APIError } from 'payload'
import type { CollectionBeforeChangeHook, CollectionConfig } from 'payload'
import { isMcpRequest } from '../access/mcpMoney'
import { sowDocumentMoneyChanges } from '@/lib/mcp/writeGuard'
import { adminOrUser, adminOrProjectMember } from '../access'

/**
 * MCP updates may not change a SOW's money terms in `documentData` (#11): the
 * Payload-level half of save_sow's lock (src/lib/mcp/writeGuard.ts
 * sowDocumentMoneyChanges), so a REST PATCH with an OAuth bearer or API key is
 * refused as well. Staff browser sessions are unaffected.
 */
export const rejectMcpSowMoneyEdits: CollectionBeforeChangeHook = ({ data, operation, originalDoc, req }) => {
  if (operation !== 'update' || !data?.documentData || !originalDoc?.documentData || !isMcpRequest(req)) return data
  const packageLinked = Boolean(data.packageRef ?? originalDoc.packageRef)
  const changed = sowDocumentMoneyChanges(originalDoc.documentData, data.documentData, { packageLinked })
  if (changed.length) {
    throw new APIError(
      `SOW money terms are read-only over MCP (${changed.join(', ')}). Send them back unchanged or leave them out.`,
      403,
    )
  }
  return data
}

/**
 * Files Collection
 *
 * Represents documents and files that can be linked to projects and sprints.
 * Provides centralized file management for the spac4es project management system.
 * Features:
 * - File upload with media relationship
 * - File type categorization
 * - Project and sprint associations
 * - Tag-based organization
 * - Version tracking
 * - Role-based access control
 */
export const Files: CollectionConfig = {
  slug: 'files',
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'documentTemplate', 'documentStatus', 'clientAccount', 'project', 'createdAt'],
    group: 'Project Management',
    description: 'Manage documents and files linked to projects and sprints',
  },
  access: {
    create: adminOrUser, // Only admin/user can upload files
    read: adminOrProjectMember, // Admins see all; users/clients see only files on their projects
    update: adminOrUser, // Only admin/user can update file metadata
    delete: adminOrUser, // Only admin/user can delete files
  },
  hooks: {
    beforeChange: [rejectMcpSowMoneyEdits],
    beforeValidate: [
      ({ data, operation }) => {
        // Auto-populate name from file if name is empty
        if (operation === 'create' && data && !data.name && data.file) {
          // The file name will be inherited from the media collection
          // If file is an object with name, use it; otherwise it will be populated by the relationship
          if (typeof data.file === 'object' && data.file?.filename) {
            // Remove extension for cleaner name display
            const filename = data.file.filename
            data.name = filename.split('.').slice(0, -1).join('.')
          }
        }
        return data
      },
    ],
  },
  fields: [
    // ============================================================================
    // BASIC INFORMATION
    // ============================================================================

    {
      type: 'row',
      fields: [
        {
          name: 'name',
          type: 'text',
          required: true,
          index: true,
          admin: {
            description: 'File or document name (auto-populated from filename if not provided)',
            width: '70%',
          },
        },
        {
          name: 'fileType',
          type: 'select',
          defaultValue: 'document',
          options: [
            { label: 'Document', value: 'document' },
            { label: 'Image', value: 'image' },
            { label: 'Spreadsheet', value: 'spreadsheet' },
            { label: 'Presentation', value: 'presentation' },
            { label: 'PDF', value: 'pdf' },
            { label: 'Other', value: 'other' },
          ],
          admin: {
            description: 'Type of file',
            width: '30%',
          },
        },
      ],
    },

    {
      name: 'description',
      type: 'textarea',
      admin: {
        description: 'Description of the file contents or purpose',
      },
    },

    // ============================================================================
    // FILE UPLOAD
    // ============================================================================

    {
      name: 'file',
      type: 'upload',
      relationTo: 'media',
      admin: {
        description: 'Upload a file or document (optional for generated documents)',
      },
    },

    // ============================================================================
    // GENERATED DOCUMENT
    // ============================================================================

    {
      name: 'documentTemplate',
      type: 'select',
      options: [
        { label: 'NDA', value: 'nda' },
        { label: 'Scope of Work', value: 'sow' },
      ],
      admin: {
        description: 'Template type for generated documents',
      },
    },

    {
      name: 'documentBrand',
      type: 'select',
      options: [
        { label: 'Personal (Chance Noonan)', value: 'personal' },
        { label: 'ORCACLUB', value: 'orcaclub' },
      ],
      admin: {
        description: 'Branding used when document was generated',
      },
    },

    {
      name: 'documentData',
      type: 'json',
      admin: {
        description: 'Stored form data for regenerating this document',
      },
    },

    // ── Execution tracking ────────────────────────────────────────────────────
    // Where a generated agreement stands. `sent` is set by the send action;
    // `executed` is set by hand once the countersigned copy comes back. Nothing
    // infers execution — an NDA is signed when someone confirms it was.

    {
      type: 'row',
      fields: [
        {
          name: 'documentStatus',
          type: 'select',
          defaultValue: 'draft',
          options: [
            { label: 'Draft', value: 'draft' },
            { label: 'Sent', value: 'sent' },
            { label: 'Executed', value: 'executed' },
          ],
          admin: {
            description: 'Where this agreement stands',
            width: '34%',
          },
        },
        {
          name: 'sentAt',
          type: 'date',
          admin: {
            description: 'When it was last emailed out',
            width: '33%',
            readOnly: true,
          },
        },
        {
          name: 'executedDate',
          type: 'date',
          admin: {
            description: 'Date both parties signed',
            width: '33%',
          },
        },
      ],
    },

    // ============================================================================
    // RELATIONSHIPS
    // ============================================================================

    {
      name: 'clientAccount',
      type: 'relationship',
      relationTo: 'client-accounts',
      index: true,
      admin: {
        description: 'Client this document belongs to (set when generated from a client record)',
      },
    },

    // The inverse of `packages.sowDocument`. The link used to run one way, which
    // meant anything holding the file alone — the Files tab's preview and its
    // send action — rendered `documentData` raw and missed the package's own
    // client, pricing, and payment schedule. With the back-reference, every
    // reader can go through `resolveFileSowData` instead.
    {
      name: 'packageRef',
      type: 'relationship',
      relationTo: 'packages',
      index: true,
      admin: {
        readOnly: true,
        description: 'Package this document was generated from — its pricing and client always win',
      },
    },

    {
      type: 'row',
      fields: [
        {
          name: 'project',
          type: 'relationship',
          relationTo: 'projects',
          admin: {
            description: 'Project this file belongs to (optional)',
            width: '50%',
          },
        },
        {
          name: 'sprint',
          type: 'relationship',
          relationTo: 'sprints',
          admin: {
            description: 'Sprint this file is a deliverable for (optional)',
            width: '50%',
          },
        },
      ],
    },

    // ============================================================================
    // METADATA
    // ============================================================================

    {
      type: 'row',
      fields: [
        {
          name: 'version',
          type: 'text',
          admin: {
            description: 'Version number (e.g., "1.0", "2.1")',
            width: '50%',
          },
        },
        {
          name: 'tags',
          type: 'text',
          hasMany: true,
          admin: {
            description: 'Tags for organization (e.g., "contract", "design", "invoice")',
            width: '50%',
          },
        },
      ],
    },
  ],
}

export default Files
