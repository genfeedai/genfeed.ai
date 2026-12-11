import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelCategory } from '@genfeedai/contracts';
import {
  MODEL_STRENGTHS,
  type ModelStrength,
} from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';

/** The registry fields strengths are read from. */
export type ModelStrengthSource = Pick<
  ModelDocument,
  | 'capabilities'
  | 'category'
  | 'description'
  | 'label'
  | 'operatorOverriddenFields'
  | 'providerInputSchema'
  | 'recommendedFor'
  | 'supportsFeatures'
>;

/**
 * What provider text has to say for a model to count as strong at something.
 * Applied to what the provider published about the model (name, description,
 * prompt field help), so a newly discovered model gets strengths with no code
 * and no hand-written catalog row.
 */
const STRENGTH_TEXT_PATTERNS: Readonly<Record<ModelStrength, RegExp>> = {
  artistic:
    /\b(?:anime|cartoon|illustrat\w*|painting|paint|artistic|art style|stylized|stylised|sketch|concept art|manga|3d render)\b/,
  cinematic:
    /\b(?:cinematic|cinema|film(?:ic)?|movie|filmmaking|camera movement|camera control)\b/,
  landscape: /\b(?:landscape|scenery|nature|outdoor|environment|panorama)s?\b/,
  photorealistic:
    /\b(?:photo-?real\w*|photograph\w*|realistic|lifelike|true-to-life)\b/,
  portrait:
    /\b(?:portrait|face|facial|character|identity|avatar|human|people)s?\b/,
  product:
    /\b(?:products?|e-?commerce|packshot|packaging|commercial|advert\w*|mockup)\b/,
  'text-rendering':
    /\b(?:typograph\w*|text rendering|render(?:s|ing)? text|legible text|text-in-image|in-image text|logos?|lettering|poster)\b/,
};

/** Only models that make pictures or footage have strengths to derive. */
const VISUAL_CATEGORIES: ReadonlySet<string> = new Set([
  ModelCategory.IMAGE,
  ModelCategory.IMAGE_EDIT,
  ModelCategory.VIDEO,
  ModelCategory.VIDEO_EDIT,
]);

/** Input-field names that only style-controllable models carry. */
const ARTISTIC_SCHEMA_FIELD_PATTERN = /^style(?:_|$)|^style[A-Z]/;

function readText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The text the provider published about how the model is prompted: its schema
 * title and description, and the help text of its prompt field.
 */
function readSchemaText(schema: unknown): {
  fieldNames: string[];
  text: string;
} {
  if (!isRecord(schema)) {
    return { fieldNames: [], text: '' };
  }
  const record = schema;
  const properties = isRecord(record.properties) ? record.properties : {};
  const prompt = isRecord(properties.prompt) ? properties.prompt : undefined;
  return {
    fieldNames: Object.keys(properties),
    text: [
      readText(record.title),
      readText(record.description),
      readText(prompt?.description),
    ].join(' '),
  };
}

function readList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/**
 * Strengths derived from provider metadata alone: what the registry row and
 * its provider schema say, never a model key. A hand-listed entry in
 * `capabilities`, `supportsFeatures` or `recommendedFor` that is in the
 * vocabulary counts as well, and `stylized` and `creative` capabilities read
 * as artistic.
 */
export function deriveModelStrengths(
  model: ModelStrengthSource,
): ModelStrength[] {
  if (!VISUAL_CATEGORIES.has(String(model.category))) {
    return [];
  }
  const schema = readSchemaText(model.providerInputSchema);
  const text = [model.label, model.description, schema.text]
    .map(readText)
    .join(' ')
    .toLowerCase();
  const declared = new Set<string>([
    ...readList(model.capabilities),
    ...readList(model.supportsFeatures),
    ...readList(model.recommendedFor),
  ]);
  const isStylable =
    declared.has('stylized') ||
    declared.has('creative') ||
    schema.fieldNames.some((name) => ARTISTIC_SCHEMA_FIELD_PATTERN.test(name));

  return MODEL_STRENGTHS.filter(
    (strength) =>
      declared.has(strength) ||
      STRENGTH_TEXT_PATTERNS[strength].test(text) ||
      (strength === 'artistic' && isStylable),
  );
}

/**
 * The strengths the router scores against. An operator who edited the list
 * owns it outright: nothing is derived on top, so removing a strength sticks.
 * Otherwise what the provider metadata shows is added to whatever the row
 * already lists, and entries outside the vocabulary keep matching prompt
 * keywords as they always did.
 */
export function resolveModelStrengths(model: ModelStrengthSource): string[] {
  const listed = readList(model.recommendedFor);
  if (readList(model.operatorOverriddenFields).includes('recommendedFor')) {
    return listed;
  }
  return [...new Set([...listed, ...deriveModelStrengths(model)])];
}

/** Keeps an operator's list to the vocabulary, in vocabulary order. */
export function normalizeModelStrengths(
  values: readonly string[],
): ModelStrength[] {
  return MODEL_STRENGTHS.filter((strength) => values.includes(strength));
}
