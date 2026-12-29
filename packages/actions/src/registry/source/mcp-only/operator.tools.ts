import type { SourceTool } from '../../../interfaces/source-tool.interface';

/**
 * Operator tools: platform staff and self-hosted superadmins managing any
 * organization from `/mcp/admin`. They wrap the reviewed `/admin/*` routes with
 * the organization as an explicit argument. Writes preview first: the first call
 * changes nothing and returns the diff, and the same call with
 * `confirmed: true` applies it.
 */
export const OPERATOR_READ_ACTIONS = [
  'organizations',
  'apps',
  'organization',
  'brands',
  'members',
  'credit_usage',
  'credit_ledger',
] as const;

export const OPERATOR_WRITE_ACTIONS = [
  'credit_grant',
  'member_add',
  'brand_create',
  'brand_update',
  'brand_os_approve',
] as const;

export const MCP_OPERATOR_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Platform operators: read any organization. organizations lists every organization with owner, tier and member count; apps lists the apps each organization sees; organization returns one organization with its brands, members and credit usage; brands lists the brands of an organization (pass brandId for one); members lists its members; credit_usage returns the last 30 days; credit_ledger returns the ledger rows between from and to (at most 31 days). Read-only.',
    name: 'get_operator',
    parameters: {
      properties: {
        action: {
          description: 'What to read.',
          enum: [...OPERATOR_READ_ACTIONS],
          type: 'string',
        },
        brandId: {
          description:
            'With action brands: read one brand of the organization.',
          type: 'string',
        },
        from: {
          description:
            'With action credit_ledger: window start, an ISO timestamp with offset.',
          type: 'string',
        },
        includeDeleted: {
          description: 'With action organizations: also list deleted ones.',
          type: 'boolean',
        },
        limit: {
          description:
            'Rows per page for organizations and apps (up to 100), or ledger rows (up to 500).',
          type: 'number',
        },
        organizationId: {
          description:
            'The organization to read. Required for every action except organizations and apps.',
          type: 'string',
        },
        page: {
          description: 'Page number for organizations and apps, from 1.',
          type: 'number',
        },
        to: {
          description:
            'With action credit_ledger: window end, an ISO timestamp with offset.',
          type: 'string',
        },
      },
      required: ['action'],
      type: 'object',
    },
    requiredRole: 'admin',
  },
  {
    creditCost: 0,
    description:
      'Platform operators: change any organization. credit_grant adds credits (amount, reason, optional expiresInDays), member_add adds a person without sending email (email, roleKey admin or member, brandIds for a member), brand_create makes a brand (label), brand_update edits kit fields, brand_os_approve applies kit fields and approves the brand’s Brand OS draft. The first call changes nothing and returns a preview; call again with the same arguments and confirmed true to apply it. A repeat of a confirmed call never applies twice. Every change is logged with the acting operator.',
    name: 'manage_operator',
    parameters: {
      properties: {
        action: {
          description: 'What to change.',
          enum: [...OPERATOR_WRITE_ACTIONS],
          type: 'string',
        },
        amount: {
          description: 'With credit_grant: whole credits to add, 1 to 100000.',
          type: 'number',
        },
        brandId: {
          description:
            'With brand_update and brand_os_approve: the brand to change.',
          type: 'string',
        },
        brandIds: {
          description:
            'With member_add: brands to assign. Required on Cloud for a member who has none.',
          items: { type: 'string' },
          type: 'array',
        },
        confirmed: {
          description:
            'Apply the change. Leave unset to get the preview; set true only after the operator has seen it.',
          type: 'boolean',
        },
        email: {
          description: 'With member_add: the person’s email.',
          type: 'string',
        },
        expiresInDays: {
          description: 'With credit_grant: days until the credits expire.',
          type: 'number',
        },
        fields: {
          additionalProperties: false,
          description:
            'With brand_create and brand_update: the kit fields to set. With brand_os_approve: the voice and guideline fields to apply before approving.',
          properties: {
            backgroundColor: { type: 'string' },
            description: { type: 'string' },
            fontFamily: { type: 'string' },
            label: { type: 'string' },
            primaryColor: { type: 'string' },
            promptGuidelines: { type: 'string' },
            secondaryColor: { type: 'string' },
            voiceAudience: { items: { type: 'string' }, type: 'array' },
            voiceDoNotSoundLike: { items: { type: 'string' }, type: 'array' },
            voiceMessagingPillars: { items: { type: 'string' }, type: 'array' },
            voiceSampleOutput: { type: 'string' },
            voiceStyle: { type: 'string' },
            voiceTone: { type: 'string' },
            voiceValues: { items: { type: 'string' }, type: 'array' },
            watermarkOpacity: { type: 'number' },
            watermarkPosition: {
              enum: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
              type: 'string',
            },
            watermarkText: { type: 'string' },
          },
          type: 'object',
        },
        firstName: {
          description: 'With member_add: first name for a new account.',
          type: 'string',
        },
        lastName: {
          description: 'With member_add: last name for a new account.',
          type: 'string',
        },
        organizationId: {
          description: 'The organization to change.',
          type: 'string',
        },
        reason: {
          description:
            'With credit_grant: why, at least 8 characters. It is kept on the ledger and keys the retry guard, so a second grant of the same size needs a different reason.',
          type: 'string',
        },
        roleKey: {
          description: 'With member_add: admin (default) or member.',
          enum: ['admin', 'member'],
          type: 'string',
        },
      },
      required: ['action', 'organizationId'],
      type: 'object',
    },
    requiredRole: 'admin',
  },
];
