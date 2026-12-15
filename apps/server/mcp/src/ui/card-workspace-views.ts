import type {
  McpCard,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { readableLabel } from '@mcp/shared/utils/tool-result-text.util';
import {
  chips,
  fact,
  formatAmount,
  list,
  record,
  rows,
  single,
  summaryCard,
  text,
  words,
} from '@mcp/ui/card-fields';

/** Cards for what a brand knows about itself and what happened in a workspace. */

/** A camelCase field name as a person reads it: `contentTypes` → Content types. */
function fieldLabel(key: string): string {
  return words(readableLabel(key));
}

/** `get_brand_completeness`: how complete the brand is and what is missing. */
export function buildBrandCompletenessView(
  data: Record<string, unknown>,
): McpCardView {
  const missing = list(data.incompleteFieldKeys).map(fieldLabel);
  const score = data.overallScore;
  return single(
    'Brand profile',
    summaryCard('Brand profile', chips('Still missing', missing), {
      description: missing.length ? '' : 'Nothing is missing.',
      id: 'brand-completeness',
      metrics:
        typeof score === 'number' && Number.isFinite(score)
          ? [
              {
                isPrimary: true,
                label: 'Complete',
                value: `${Math.round(score)}%`,
              },
            ]
          : [],
    }),
  );
}

/** `get_brand_context`: which parts of the brand reach the writing, and which are empty. */
export function buildBrandContextView(
  data: Record<string, unknown>,
): McpCardView {
  const identity = record(record(data.layers).identity);
  const layers = rows(data.layerStatus);
  const named = (isEmpty: boolean) =>
    layers
      .filter((layer) => (layer.isEmpty === true) === isEmpty)
      .map((layer) => fieldLabel(text(layer, 'layer')))
      .filter(Boolean);
  return single(
    'Brand context',
    summaryCard(
      text(data, 'brandName') || text(identity, 'name') || 'Brand context',
      [
        ...chips('In use', named(false), 24),
        ...chips('Empty', named(true), 24),
        ...chips(
          'Skills',
          rows(data.skills)
            .map((skill) => text(skill, 'name'))
            .filter(Boolean),
        ),
        ...fact('Model', text(record(data.model), 'label')),
      ],
      {
        description: text(identity, 'description').slice(0, 4000),
        id: 'brand-context',
      },
    ),
  );
}

/** An activity's `value` is JSON written as text; anything else has no details. */
function activityDetails(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string') return record(value);
  try {
    return record(JSON.parse(value));
  } catch {
    return {};
  }
}

function activityCard(value: Record<string, unknown>): McpCard {
  const row: Record<string, unknown> = {
    ...value,
    ...record(value.attributes),
  };
  const details = activityDetails(row.value);
  const key = text(row, 'key');
  const amount = details.value;
  const isCredits =
    key.startsWith('credits') &&
    typeof amount === 'number' &&
    Number.isFinite(amount);
  return summaryCard(
    text(details, 'description', 'title', 'label') || words(key) || 'Activity',
    [
      ...(isCredits
        ? fact(
            key === 'credits-remove' ? 'Credits used' : 'Credits',
            formatAmount(Math.abs(amount)),
          )
        : []),
      ...fact('Brand', text(row, 'brandLabel')),
      ...fact('By', text(row, 'userLabel')),
    ],
    { date: text(row, 'createdAt'), id: text(row, 'id') },
  );
}

/** `get_activity`: what happened, for which brand, and what it cost. */
export function buildActivityView(payload: unknown): McpCardView {
  const items = Array.isArray(payload)
    ? payload
    : Object.values(record(payload)).find(Array.isArray);
  const activities = rows(items);
  return {
    cards: activities.slice(0, 24).map(activityCard),
    layout: 'cards',
    title: 'Activity',
    total: activities.length,
  };
}
