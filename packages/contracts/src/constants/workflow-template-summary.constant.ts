/**
 * What a client needs to know about a catalog workflow before it runs one:
 * the inputs to fill, the outputs it returns and the media steps that cost
 * credits. Pure and dependency-free, so the API, the MCP server and the
 * marketing site build the same summary from the same template.
 */

import { isRecord, readNonBlankString } from './type-guards.constant';

export interface WorkflowTemplateInputSummary {
  /** Set for media inputs: the values the input accepts. */
  accepts?: 'library-asset-id-or-url';
  defaultValue?: unknown;
  key: string;
  label: string;
  required: boolean;
  type: string;
}

export interface WorkflowTemplateMediaNodeSummary {
  actionId: string;
  aspectRatio?: string;
  duration?: number;
  height?: number;
  /** One-based branch of a variations workflow. */
  variationIndex?: number;
  model?: string;
  nodeId: string;
  resolution?: string;
  width?: number;
}

export interface WorkflowTemplateSummary {
  category: string;
  description: string;
  inputs: WorkflowTemplateInputSummary[];
  key: string;
  mediaNodes: WorkflowTemplateMediaNodeSummary[];
  name: string;
  outputs: string[];
  /** Number of variation branches, or 1 when the workflow has none. */
  variations: number;
}

export type WorkflowTemplateEstimateStatus =
  | 'free'
  | 'partial'
  | 'quoted'
  | 'unavailable';

export interface WorkflowTemplateEstimate {
  /** Credits for one run with default inputs and all variations. Null when no step could be priced. */
  credits: number | null;
  /** Credits for a run with one variation, when the workflow has variations. */
  oneVariationCredits?: number | null;
  /** Steps that can spend credits and have no price here: no model, or none known. */
  unpricedNodeIds: string[];
  status: WorkflowTemplateEstimateStatus;
}

/** A step other than a media step that can spend credits. Null means it has no price here. */
export interface WorkflowTemplateOtherPaidStep {
  credits: number | null;
  nodeId: string;
  variationIndex?: number;
}

/** The fields of a template or a saved workflow the summary reads. */
export interface WorkflowTemplateSummarySource {
  category?: string;
  description?: string;
  id?: string;
  inputVariables?: ReadonlyArray<{
    defaultValue?: unknown;
    key: string;
    label?: string;
    required?: boolean;
    type?: string;
  }>;
  key?: string;
  label?: string;
  name?: string;
  nodes?: ReadonlyArray<{
    data?: { config?: Record<string, unknown> };
    id: string;
    type?: string;
  }>;
}

const MEDIA_ACTION_IDS: ReadonlySet<string> = new Set([
  'imageGen',
  'motionControl',
  'videoGen',
]);

const ASSET_INPUT_TYPES: ReadonlySet<string> = new Set([
  'audio',
  'image',
  'video',
]);

const text = readNonBlankString;

const positive = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;

export function isWorkflowAssetInputType(type: string | undefined): boolean {
  return type !== undefined && ASSET_INPUT_TYPES.has(type);
}

/** The compact summary of one catalog workflow. */
export function summarizeWorkflowTemplate(
  template: WorkflowTemplateSummarySource,
): WorkflowTemplateSummary {
  const inputs: WorkflowTemplateInputSummary[] = (
    template.inputVariables ?? []
  ).map((variable) => {
    const type = variable.type ?? 'text';
    return {
      ...(isWorkflowAssetInputType(type)
        ? { accepts: 'library-asset-id-or-url' as const }
        : {}),
      ...(variable.defaultValue !== undefined
        ? { defaultValue: variable.defaultValue }
        : {}),
      key: variable.key,
      label: variable.label ?? variable.key,
      required: variable.required === true,
      type,
    };
  });

  const outputs: string[] = [];
  const mediaNodes: WorkflowTemplateMediaNodeSummary[] = [];
  const variationRanks = new Set<number>();

  for (const node of template.nodes ?? []) {
    const config = isRecord(node.data?.config) ? node.data.config : {};
    const actionId = text(config.actionId);
    const parameters = isRecord(config.parameters) ? config.parameters : {};

    if (actionId === 'workflow.collect-output') {
      const name = text(parameters.outputName) ?? node.id;
      if (!outputs.includes(name)) outputs.push(name);
      continue;
    }
    if (!actionId || !MEDIA_ACTION_IDS.has(actionId)) continue;

    const variationIndex = positive(config.variationIndex);
    if (variationIndex !== undefined) variationRanks.add(variationIndex);
    const model = text(parameters.model);
    const aspectRatio = text(parameters.aspectRatio);
    const resolution = text(parameters.resolution);
    const duration = positive(parameters.duration);
    const width = positive(parameters.width);
    const height = positive(parameters.height);
    mediaNodes.push({
      actionId,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(duration !== undefined ? { duration } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(model ? { model } : {}),
      nodeId: node.id,
      ...(resolution ? { resolution } : {}),
      ...(variationIndex !== undefined ? { variationIndex } : {}),
      ...(width !== undefined ? { width } : {}),
    });
  }

  return {
    category: template.category ?? 'general',
    description: template.description ?? '',
    inputs,
    key: template.key ?? template.id ?? '',
    mediaNodes,
    name: template.name ?? template.label ?? template.key ?? template.id ?? '',
    outputs,
    variations: Math.max(variationRanks.size, 1),
  };
}

/**
 * Adds up the price of a template's paid steps. `creditsFor` is the caller's
 * price lookup (the API quotes the model tariff; the marketing site reads its
 * own model data) and returns null for a step it cannot price. A media step
 * with no model is never priced here: the router picks the model when the run
 * starts. `otherPaidSteps` are the steps the media list leaves out, such as lip
 * sync: a template is only free when it has neither.
 */
export function estimateWorkflowTemplateCredits(
  summary: Pick<WorkflowTemplateSummary, 'mediaNodes' | 'variations'>,
  creditsFor: (node: WorkflowTemplateMediaNodeSummary) => number | null,
  otherPaidSteps: readonly WorkflowTemplateOtherPaidStep[] = [],
): WorkflowTemplateEstimate {
  const steps: WorkflowTemplateOtherPaidStep[] = [
    ...summary.mediaNodes.map((node) => ({
      credits: node.model ? creditsFor(node) : null,
      nodeId: node.nodeId,
      variationIndex: node.variationIndex,
    })),
    ...otherPaidSteps,
  ];
  if (steps.length === 0) {
    return { credits: 0, status: 'free', unpricedNodeIds: [] };
  }

  const priced = steps.flatMap(({ credits, variationIndex }) =>
    credits !== null && Number.isFinite(credits)
      ? [{ credits, variationIndex }]
      : [],
  );
  const unpricedNodeIds = steps
    .filter(({ credits }) => credits === null || !Number.isFinite(credits))
    .map(({ nodeId }) => nodeId);

  const sum = (items: typeof priced) =>
    items.reduce((total, { credits }) => total + credits, 0);
  const status: WorkflowTemplateEstimateStatus =
    priced.length === 0
      ? 'unavailable'
      : unpricedNodeIds.length > 0
        ? 'partial'
        : 'quoted';

  return {
    credits: priced.length === 0 ? null : sum(priced),
    ...(summary.variations > 1 && priced.length > 0
      ? {
          oneVariationCredits: sum(
            priced.filter(({ variationIndex }) => (variationIndex ?? 1) <= 1),
          ),
        }
      : {}),
    status,
    unpricedNodeIds,
  };
}

const NON_ALPHANUMERIC = /[^a-z0-9]+/;

function searchTokens(text: string): string[] {
  return text.toLowerCase().split(NON_ALPHANUMERIC).filter(Boolean);
}

/** A plural query word ("thumbnails", "reels") matches the singular in the catalog. */
function singular(word: string): string {
  return word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;
}

/**
 * Catalog workflows that match a deliverable ("youtube thumbnail", "padel
 * reel"), best first. Every word of the query must appear in the key, name,
 * category or description; a word in the key or name counts three times, and
 * the whole query written in a row in the key or name adds a bonus, so
 * `youtube-thumbnail-script` leads "youtube thumbnail". An empty query keeps
 * the catalog as it is. A plural query word matches the singular.
 */
export function searchWorkflowTemplates<T>(
  items: readonly T[],
  query: string | undefined,
  read: (item: T) => {
    category: string;
    description: string;
    key: string;
    name: string;
  },
): T[] {
  const words = searchTokens(query ?? '').map(singular);
  if (words.length === 0) return [...items];

  const scored: Array<{ item: T; order: number; score: number }> = [];
  for (const [order, item] of items.entries()) {
    const fields = read(item);
    const title = searchTokens(`${fields.key} ${fields.name}`);
    const rest = searchTokens(`${fields.category} ${fields.description}`);
    let score = 0;
    let matchesEveryWord = true;
    for (const word of words) {
      if (title.some((token) => token.startsWith(word))) score += 3;
      else if (rest.some((token) => token.startsWith(word))) score += 1;
      else matchesEveryWord = false;
    }
    if (!matchesEveryWord) continue;
    if (` ${title.join(' ')} `.includes(` ${words.join(' ')} `)) score += 5;
    scored.push({ item, order, score });
  }
  return scored
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .map(({ item }) => item);
}
