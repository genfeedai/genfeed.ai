import type { SourceTool } from '../../interfaces/source-tool.interface';

/**
 * Library organisation: rename, file, tag, trash and restore assets, and keep
 * the folders they are filed in. Every call is bound to the caller's
 * organization and brand, like the Library's own REST routes. Surface
 * availability is declared only in `curated-actions.catalog.ts`.
 */

/** At most this many assets per call, like the Library's bulk actions. */
export const LIBRARY_ASSET_BATCH_LIMIT = 50;

const ASSET_IDS_PROPERTY = {
  description: `Library asset ids from get_assets, at most ${LIBRARY_ASSET_BATCH_LIMIT}. Ids outside your organization or brand are reported as failed and never changed.`,
  items: { minLength: 1, type: 'string' },
  maxItems: LIBRARY_ASSET_BATCH_LIMIT,
  minItems: 1,
  type: 'array',
};

const FOLDER_ID_PROPERTY = {
  description: 'Library folder id from upload_media(action=folders).',
  minLength: 1,
  type: 'string',
};

const FOLDER_NAME_PROPERTY = {
  description: 'Folder name as the Library shows it.',
  maxLength: 120,
  minLength: 1,
  type: 'string',
};

export const OVERLAP_LIBRARY_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Rename Library assets: set the label and, optionally, the description each asset shows in the Library. Each item names one asset. Returns the renamed and failed ids.',
    name: 'rename_assets',
    parameters: {
      properties: {
        assets: {
          description: `Assets to rename, at most ${LIBRARY_ASSET_BATCH_LIMIT}.`,
          items: {
            properties: {
              assetId: { minLength: 1, type: 'string' },
              description: {
                description: 'New description; omit to keep the current one.',
                maxLength: 2000,
                type: 'string',
              },
              label: {
                description: 'New name.',
                maxLength: 200,
                minLength: 1,
                type: 'string',
              },
            },
            required: ['assetId', 'label'],
            type: 'object',
          },
          maxItems: LIBRARY_ASSET_BATCH_LIMIT,
          minItems: 1,
          type: 'array',
        },
      },
      required: ['assets'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'File Library assets in a folder, or take them out of every folder with folderId null. The folder must belong to your organization and brand. Returns the moved and failed ids.',
    name: 'move_assets_to_folder',
    parameters: {
      properties: {
        assetIds: ASSET_IDS_PROPERTY,
        folderId: {
          description:
            'Library folder id from upload_media(action=folders), or null to leave the assets unfiled.',
          anyOf: [{ minLength: 1, type: 'string' }, { type: 'null' }],
        },
      },
      required: ['assetIds', 'folderId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Add and remove tags on Library assets. Tag ids come from the tags get_assets returns. A brand tag attaches only to that brand’s assets. Returns, per tag, the changed, skipped and failed ids.',
    name: 'tag_assets',
    parameters: {
      properties: {
        addTagIds: {
          description: 'Tags to add, at most 25.',
          items: { minLength: 1, type: 'string' },
          maxItems: 25,
          type: 'array',
        },
        assetIds: ASSET_IDS_PROPERTY,
        removeTagIds: {
          description: 'Tags to remove, at most 25.',
          items: { minLength: 1, type: 'string' },
          maxItems: 25,
          type: 'array',
        },
      },
      required: ['assetIds'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Move Library assets to the trash. They leave the Library, stay on the posts that already use them, and can be restored for 30 days. Waits for approval before anything moves. Returns the trashed and failed ids.',
    name: 'trash_assets',
    parameters: {
      properties: { assetIds: ASSET_IDS_PROPERTY },
      required: ['assetIds'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Bring trashed Library assets back while their files still exist (30 days). Returns the restored and failed ids.',
    name: 'restore_assets',
    parameters: {
      properties: { assetIds: ASSET_IDS_PROPERTY },
      required: ['assetIds'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'List the Library folders of your organization and brand: id, name, description, parentId and createdAt. Read-only.',
    name: 'get_library_folders',
    parameters: {
      properties: {
        parentId: {
          description:
            'Only the folders directly inside this folder; null for top-level folders. Omit for every folder.',
          anyOf: [{ minLength: 1, type: 'string' }, { type: 'null' }],
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Create a Library folder, at the top level or inside parentId. A folder inside a brand folder belongs to that brand. Returns the folder.',
    name: 'create_library_folder',
    parameters: {
      properties: {
        description: {
          description: 'Optional description.',
          maxLength: 2000,
          type: 'string',
        },
        name: FOLDER_NAME_PROPERTY,
        parentId: {
          description: 'Folder to create it inside; omit for the top level.',
          minLength: 1,
          type: 'string',
        },
      },
      required: ['name'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description: 'Rename a Library folder. Returns the folder.',
    name: 'rename_library_folder',
    parameters: {
      properties: {
        folderId: FOLDER_ID_PROPERTY,
        name: FOLDER_NAME_PROPERTY,
      },
      required: ['folderId', 'name'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Delete a Library folder. Its assets and inner folders are not deleted. Waits for approval before anything is deleted.',
    name: 'delete_library_folder',
    parameters: {
      properties: { folderId: FOLDER_ID_PROPERTY },
      required: ['folderId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
