import { createHash } from 'node:crypto';
import type { OperatorClient } from '@mcp/services/client/operator.client';
import { toolDataText } from '@mcp/ui/card-text';

export const OPERATOR_TOOL_NAMES: ReadonlySet<string> = new Set([
  'get_operator',
  'manage_operator',
]);

type Args = Record<string, unknown>;
type Fields = Record<string, unknown>;

const BRAND_KIT_FIELDS = [
  'backgroundColor',
  'description',
  'fontFamily',
  'label',
  'primaryColor',
  'secondaryColor',
  'watermarkOpacity',
  'watermarkPosition',
  'watermarkText',
] as const;

const BRAND_OS_FIELDS = [
  'description',
  'promptGuidelines',
  'voiceAudience',
  'voiceDoNotSoundLike',
  'voiceMessagingPillars',
  'voiceSampleOutput',
  'voiceStyle',
  'voiceTone',
  'voiceValues',
] as const;

const MAX_GRANT = 100_000;
const DEFAULT_EXPIRY_DAYS = 365;
const MIN_REASON_LENGTH = 8;

function text(label: string, payload: unknown) {
  return {
    content: [
      {
        text: `${label}:\n\n${toolDataText(payload)}`,
        type: 'text' as const,
      },
    ],
    structuredContent: { data: payload },
  };
}

function requiredString(args: Args, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} required`);
  }
  return value.trim();
}

function optionalNumber(args: Args, key: string): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function pick(source: unknown, allowed: readonly string[]): Fields {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return {};
  }
  const input = source as Fields;
  return Object.fromEntries(
    Object.entries(input).filter(
      ([key, value]) => allowed.includes(key) && value !== undefined,
    ),
  );
}

function unknownFieldsError(source: unknown, allowed: readonly string[]) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return undefined;
  }
  const unknown = Object.keys(source).filter((key) => !allowed.includes(key));
  return unknown.length > 0
    ? `Unknown fields: ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}`
    : undefined;
}

function requireFields(
  args: Args,
  allowed: readonly string[],
  isRequired: boolean,
): Fields {
  const problem = unknownFieldsError(args.fields, allowed);
  if (problem) throw new Error(problem);
  const fields = pick(args.fields, allowed);
  if (isRequired && Object.keys(fields).length === 0) {
    throw new Error('fields required: pass at least one field to set');
  }
  return fields;
}

function diffAgainst(current: Fields, next: Fields) {
  return Object.fromEntries(
    Object.entries(next)
      .filter(
        ([key, value]) =>
          JSON.stringify(current[key]) !== JSON.stringify(value),
      )
      .map(([key, value]) => [key, { from: current[key] ?? null, to: value }]),
  );
}

export async function handleOperatorTool(
  client: OperatorClient,
  name: string,
  args: Args,
) {
  if (name === 'get_operator') return readOperator(client, args);
  if (name === 'manage_operator') return manageOperator(client, args);
  throw new Error(`Unknown operator tool: ${name}`);
}

async function readOperator(client: OperatorClient, args: Args) {
  const action = requiredString(args, 'action');
  const page = optionalNumber(args, 'page');
  const limit = optionalNumber(args, 'limit');

  if (action === 'organizations') {
    return text(
      'Organizations',
      await client.listOrganizations({
        ...(args.includeDeleted === true ? { includeDeleted: true } : {}),
        ...(limit === undefined ? {} : { limit }),
        ...(page === undefined ? {} : { page }),
      }),
    );
  }
  if (action === 'apps') {
    return text(
      'Organization apps',
      await client.listApps({
        ...(limit === undefined ? {} : { limit }),
        ...(page === undefined ? {} : { page }),
      }),
    );
  }

  const organizationId = requiredString(args, 'organizationId');
  switch (action) {
    case 'organization': {
      const [brands, members, creditUsage] = await Promise.all([
        client.listBrands(organizationId),
        client.listMembers(organizationId),
        client.creditUsage(organizationId),
      ]);
      return text('Organization', {
        brands,
        creditUsage,
        members,
        organizationId,
      });
    }
    case 'brands':
      return typeof args.brandId === 'string' && args.brandId.trim()
        ? text(
            'Brand',
            await client.getBrand(organizationId, args.brandId.trim()),
          )
        : text('Brands', await client.listBrands(organizationId));
    case 'members':
      return text('Members', await client.listMembers(organizationId));
    case 'credit_usage':
      return text('Credit usage', await client.creditUsage(organizationId));
    case 'credit_ledger':
      return text(
        'Credit ledger',
        await client.creditLedger(organizationId, {
          from: requiredString(args, 'from'),
          ...(limit === undefined ? {} : { limit }),
          to: requiredString(args, 'to'),
        }),
      );
    default:
      throw new Error(
        `get_operator action must be one of: organizations, apps, organization, brands, members, credit_usage, credit_ledger`,
      );
  }
}

interface WritePlan {
  apply: () => Promise<unknown>;
  preview: Fields;
}

async function manageOperator(client: OperatorClient, args: Args) {
  const action = requiredString(args, 'action');
  const organizationId = requiredString(args, 'organizationId');
  const plan = await planWrite(client, action, organizationId, args);

  if (args.confirmed !== true) {
    return text('Preview. Nothing was changed', {
      action,
      confirmWith:
        'Call manage_operator again with the same arguments and confirmed true to apply this.',
      organizationId,
      preview: plan.preview,
    });
  }
  return text('Applied', {
    action,
    organizationId,
    result: await plan.apply(),
  });
}

async function planWrite(
  client: OperatorClient,
  action: string,
  organizationId: string,
  args: Args,
): Promise<WritePlan> {
  switch (action) {
    case 'credit_grant':
      return planCreditGrant(client, organizationId, args);
    case 'member_add':
      return planMemberAdd(client, organizationId, args);
    case 'brand_create':
      return planBrandCreate(client, organizationId, args);
    case 'brand_update':
      return planBrandUpdate(client, organizationId, args);
    case 'brand_os_approve':
      return planBrandOsApprove(client, organizationId, args);
    default:
      throw new Error(
        'manage_operator action must be one of: credit_grant, member_add, brand_create, brand_update, brand_os_approve',
      );
  }
}

/**
 * A retry of the same confirmed grant must not add credits twice, so the
 * ledger key is a hash of what the grant is: organization, size, expiry and
 * reason. A second grant of the same size to the same organization needs a
 * different reason, which a person reading the ledger wants anyway.
 */
export function creditGrantIdempotencyKey(input: {
  amount: number;
  expiresInDays: number;
  organizationId: string;
  reason: string;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'mcp-operator-credit-grant',
        input.organizationId,
        input.amount,
        input.expiresInDays,
        input.reason,
      ]),
    )
    .digest('hex')
    .slice(0, 40);
  return `mcp-operator-grant-${digest}`;
}

async function planCreditGrant(
  client: OperatorClient,
  organizationId: string,
  args: Args,
): Promise<WritePlan> {
  const amount = optionalNumber(args, 'amount');
  if (
    amount === undefined ||
    !Number.isInteger(amount) ||
    amount < 1 ||
    amount > MAX_GRANT
  ) {
    throw new Error(`amount must be a whole number from 1 to ${MAX_GRANT}`);
  }
  const reason = requiredString(args, 'reason');
  if (reason.length < MIN_REASON_LENGTH) {
    throw new Error(`reason must be at least ${MIN_REASON_LENGTH} characters`);
  }
  const expiresInDays =
    optionalNumber(args, 'expiresInDays') ?? DEFAULT_EXPIRY_DAYS;
  if (
    !Number.isInteger(expiresInDays) ||
    expiresInDays < 1 ||
    expiresInDays > 3650
  ) {
    throw new Error('expiresInDays must be a whole number from 1 to 3650');
  }
  const currentUsage = await client.creditUsage(organizationId);
  return {
    apply: () =>
      client.grantCredits(organizationId, {
        amount,
        expiresInDays,
        idempotencyKey: creditGrantIdempotencyKey({
          amount,
          expiresInDays,
          organizationId,
          reason,
        }),
        reason,
      }),
    preview: { amount, currentUsage, expiresInDays, reason },
  };
}

async function planMemberAdd(
  client: OperatorClient,
  organizationId: string,
  args: Args,
): Promise<WritePlan> {
  const email = requiredString(args, 'email').toLowerCase();
  const roleKey = args.roleKey === 'member' ? 'member' : 'admin';
  const brandIds = Array.isArray(args.brandIds)
    ? args.brandIds.filter((id): id is string => typeof id === 'string')
    : [];
  const brands = brandIds.length > 0 ? { brandIds } : {};
  const members = await client.listMembers(organizationId);
  const existing = members.find(
    (member) => String(member.email ?? '').toLowerCase() === email,
  );
  return {
    apply: () =>
      client.addMember(organizationId, {
        email,
        ...(typeof args.firstName === 'string'
          ? { firstName: args.firstName }
          : {}),
        ...(typeof args.lastName === 'string'
          ? { lastName: args.lastName }
          : {}),
        ...brands,
        roleKey,
      }),
    preview: {
      ...brands,
      email,
      effect: existing
        ? `Already a member (${String(existing.roleKey)}); their role becomes ${roleKey} and they are reactivated`
        : 'A membership is created, with an account if none exists. No email is sent',
      roleKey,
    },
  };
}

async function planBrandCreate(
  client: OperatorClient,
  organizationId: string,
  args: Args,
): Promise<WritePlan> {
  const fields = requireFields(args, BRAND_KIT_FIELDS, true);
  const label = typeof fields.label === 'string' ? fields.label.trim() : '';
  if (!label) throw new Error('fields.label required');
  const brands = await client.listBrands(organizationId);
  const duplicate = brands.find(
    (brand) => String(brand.label ?? '').toLowerCase() === label.toLowerCase(),
  );
  if (duplicate) {
    throw new Error(
      `A brand named "${label}" already exists in this organization (${String(duplicate.id)}). Nothing was created; use brand_update to change it.`,
    );
  }
  return {
    apply: () => client.createBrand(organizationId, fields),
    preview: { creates: fields, existingBrands: brands.length },
  };
}

async function planBrandUpdate(
  client: OperatorClient,
  organizationId: string,
  args: Args,
): Promise<WritePlan> {
  const brandId = requiredString(args, 'brandId');
  const fields = requireFields(args, BRAND_KIT_FIELDS, true);
  const current = await client.getBrand(organizationId, brandId);
  const changes = diffAgainst(current, fields);
  return {
    apply: () => client.updateBrand(organizationId, brandId, fields),
    preview: {
      brandId,
      changes,
      ...(Object.keys(changes).length === 0
        ? { note: 'The brand already has these values' }
        : {}),
    },
  };
}

async function planBrandOsApprove(
  client: OperatorClient,
  organizationId: string,
  args: Args,
): Promise<WritePlan> {
  const brandId = requiredString(args, 'brandId');
  const fields = requireFields(args, BRAND_OS_FIELDS, true);
  const current = await client.getBrand(organizationId, brandId);
  return {
    apply: () => client.approveBrandOs(organizationId, brandId, fields),
    preview: {
      brandId,
      changes: diffAgainst(current, fields),
      effect:
        'Applies these kit fields, starts the brand’s own draft and approves it. Refused if a Brand OS revision is already pending or approved',
    },
  };
}
