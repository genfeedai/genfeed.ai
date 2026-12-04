import { getToolByName } from '@genfeedai/actions';
import type {
  BrandKitApprovalDraft,
  BrandKitClient,
  BrandKitSection,
} from '@mcp/services/client/brand-kit.client';
import { z } from 'zod';

const SECTION_NAMES = {
  identity: 'brand name',
  visual_identity: 'visual identity',
  writing_voice: 'writing voice',
  strategy: 'strategy',
} satisfies Record<BrandKitSection, string>;

const sectionEditInput = z.strictObject({
  action: z.enum(['identity', 'visual_identity', 'writing_voice', 'strategy']),
  brandId: z.string().trim().min(1),
  fields: z
    .record(z.string(), z.unknown())
    .refine(
      (fields) => Object.keys(fields).length > 0,
      'At least one Brand Kit field is required',
    ),
});

const approveInput = z
  .strictObject({
    action: z.literal('approve'),
    brandId: z.string().trim().min(1),
    confirmed: z.boolean().optional(),
    revisionId: z.string().trim().min(1).optional(),
    updatedAt: z.string().trim().min(1).optional(),
  })
  .refine(
    ({ confirmed, revisionId, updatedAt }) =>
      confirmed !== true || (revisionId && updatedAt),
    'Confirming needs the revisionId and updatedAt from the first call, unchanged',
  );

const ruleInput = z.strictObject({
  action: z.literal('rule'),
  brandId: z.string().trim().min(1),
  confirmed: z.boolean().optional(),
  rules: z.array(z.string().trim().min(1).max(200)).min(1).max(5),
});

const brandKitEditInput = z.discriminatedUnion('action', [
  sectionEditInput,
  approveInput,
  ruleInput,
]);

type BrandKitToolClient = Pick<
  BrandKitClient,
  'approveDraft' | 'getApprovalDraft' | 'saveRules' | 'updateSection'
>;

export function filterBrandKitTools<T extends { name: string }>(
  tools: T[],
  hasEditAccess?: boolean,
): T[] {
  return hasEditAccess
    ? tools
    : tools.filter(({ name }) => getToolByName(name)?.toolset !== 'brand-kit');
}

function toolResult(
  data: Record<string, unknown>,
  text: string,
): {
  content: Array<{ text: string; type: 'text' }>;
  structuredContent: { data: Record<string, unknown> };
} {
  return {
    structuredContent: { data },
    content: [{ type: 'text' as const, text }],
  };
}

/** What the person is asked to confirm, or why the draft cannot be approved here. */
function approvalPreview(brandId: string, draft: BrandKitApprovalDraft) {
  const data = { action: 'approve', approved: false, brandId, draft };
  if (draft.needsWebReview)
    return toolResult(
      data,
      'Nothing was approved. This draft carries generation rules that must be read in full, so the owner approves it in the Genfeed web app (Settings, Brand Kit).',
    );
  if (!draft.name)
    return toolResult(
      data,
      'Nothing was approved. The draft has no brand name yet. Set it first with action identity and a label, then ask again.',
    );
  return toolResult(
    data,
    `Nothing was approved yet. Show the person the brand name "${draft.name}"${draft.description ? ` and description "${draft.description}"` : ''} (draft version ${draft.version}) and ask them to confirm, in this conversation, that this Brand Kit becomes the approved one. Only after they agree, repeat this call with confirmed true and the same revisionId ${draft.revisionId} and updatedAt ${draft.updatedAt}. Never set confirmed on your own.`,
  );
}

/** The rule as it would be saved, and what the person is asked to confirm. */
function rulePreview(
  brandId: string,
  rules: string[],
  result: { added: string[]; alreadySaved?: string[] },
) {
  const data = {
    action: 'rule',
    added: result.added,
    alreadySaved: result.alreadySaved ?? [],
    brandId,
    saved: false,
  };
  if (result.added.length === 0)
    return toolResult(
      data,
      'Nothing was saved. The brand already has this rule, so there is nothing to confirm.',
    );
  return toolResult(
    data,
    `Nothing was saved yet. Show the person ${result.added.map((rule) => `"${rule}"`).join(' and ')} as the brand ${result.added.length === 1 ? 'rule' : 'rules'} to add (each is saved word for word) and ask them to confirm, in this conversation, that every later text for this brand follows ${result.added.length === 1 ? 'it' : 'them'}. Only after they agree, repeat this call with confirmed true and the same rules. Never set confirmed on your own.`,
  );
}

export async function handleBrandKitTool(
  client: BrandKitToolClient,
  args: Record<string, unknown>,
) {
  const input = brandKitEditInput.parse(args);
  if (input.action === 'approve') {
    const { brandId, confirmed, revisionId, updatedAt } = input;
    if (confirmed !== true)
      return approvalPreview(brandId, await client.getApprovalDraft(brandId));
    await client.approveDraft(brandId, {
      revisionId: revisionId ?? '',
      updatedAt: updatedAt ?? '',
    });
    return toolResult(
      { action: 'approve', approved: true, brandId, revisionId },
      'Approved the Brand Kit. Branded generation for this brand now uses it.',
    );
  }
  if (input.action === 'rule') {
    const { brandId, confirmed, rules } = input;
    const result = await client.saveRules(brandId, rules, confirmed === true);
    if (!result.saved) return rulePreview(brandId, rules, result);
    return toolResult(
      { action: 'rule', added: result.added, brandId, saved: true },
      result.added.length > 0
        ? `Saved ${result.added.length} brand rule${result.added.length === 1 ? '' : 's'}. The next text written for this brand in any client follows ${result.added.length === 1 ? 'it' : 'them'}.`
        : 'Nothing new was saved: the brand already has these rules.',
    );
  }
  const { action, brandId, fields } = input;
  await client.updateSection(brandId, action, fields);
  return toolResult(
    { action, brandId, updatedFields: Object.keys(fields) },
    `Saved the Brand Kit ${SECTION_NAMES[action]}.`,
  );
}
