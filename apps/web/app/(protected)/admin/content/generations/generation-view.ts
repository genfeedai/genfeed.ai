import { readRecordOrUndefined } from '@genfeedai/utils/data/extract.util';
import type {
  GenerationDirective,
  GenerationDirectiveKind,
  GenerationMediaKind,
  GenerationView,
} from '@/features/admin/props/generations.props';

const FORMULA_PREFIX_PATTERN = /^[=+\-@\t\r]/;
const CSV_SPECIAL_CHARS_PATTERN = /[",\n\r]/;

type SourceRecord = Record<string, unknown>;

const PLACEHOLDER_ASPECT_RATIO = 1;
const MIN_ASPECT_RATIO = 0.4;
const MAX_ASPECT_RATIO = 2.4;

function readText(source: SourceRecord | undefined, key: string): string {
  const value = source?.[key];
  return typeof value === 'string' ? value : '';
}

function readNumber(source: SourceRecord | undefined, key: string): number {
  const value = source?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readDate(source: SourceRecord | undefined, key: string): string {
  const value = source?.[key];
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' ? value : '';
}

/** A related record arrives as an object when included and as an id when not. */
function readPerson(value: unknown): string {
  if (typeof value === 'string') return value;
  const record = readRecordOrUndefined(value);
  return (
    readText(record, 'email') ||
    readText(record, 'handle') ||
    readText(record, 'label') ||
    readText(record, 'id')
  );
}

function readAspectRatio(...sources: Array<SourceRecord | undefined>): number {
  for (const source of sources) {
    const width = readNumber(source, 'width');
    const height = readNumber(source, 'height');
    if (width > 0 && height > 0) {
      return Math.min(
        MAX_ASPECT_RATIO,
        Math.max(MIN_ASPECT_RATIO, width / height),
      );
    }
  }
  return PLACEHOLDER_ASPECT_RATIO;
}

function readMediaKind(category: string, url: string): GenerationMediaKind {
  if (!url) return 'none';
  switch (category.toUpperCase()) {
    case 'IMAGE':
    case 'IMAGE_EDIT':
    case 'GIF':
      return 'image';
    case 'VIDEO':
    case 'VIDEO_EDIT':
      return 'video';
    case 'MUSIC':
    case 'AUDIO':
    case 'VOICE':
      return 'audio';
    default:
      return 'image';
  }
}

/**
 * The brand harness the platform applied to a prompt, as label kind plus value
 * so the panel can translate the label. The receipt is stored JSON, so every
 * field is optional.
 */
export function readDirectives(harness: unknown): GenerationDirective[] {
  const receipt = readRecordOrUndefined(harness);
  if (!receipt) return [];

  const lines: GenerationDirective[] = [];
  const add = (kind: GenerationDirectiveKind, value: unknown) => {
    if (typeof value === 'string' && value) lines.push({ kind, value });
    else if (typeof value === 'number') {
      lines.push({ kind, value: String(value) });
    }
  };

  add('enhancement', receipt.status);
  add('brandMode', receipt.brandMode);
  add('source', receipt.source);
  add('brand', receipt.brandId);
  add('brandRevision', receipt.brandRevisionVersion);

  const packs = Array.isArray(receipt.appliedPacks) ? receipt.appliedPacks : [];
  const packLabels = packs
    .map((pack) => {
      const record = readRecordOrUndefined(pack);
      const id = readText(record, 'id');
      const version = readText(record, 'version');
      return id ? (version ? `${id}@${version}` : id) : '';
    })
    .filter(Boolean);
  if (packLabels.length > 0) {
    lines.push({ kind: 'packs', value: packLabels.join(', ') });
  }

  const knowledge = Array.isArray(receipt.knowledgeReceipts)
    ? receipt.knowledgeReceipts.length
    : 0;
  if (knowledge > 0) {
    lines.push({ kind: 'knowledgeSources', value: String(knowledge) });
  }

  return lines;
}

/** One ledger row from a generated ingredient (image, video or music). */
export function toGenerationView(ingredient: object): GenerationView {
  const source = ingredient as SourceRecord;
  const prompt = readRecordOrUndefined(source.prompt);
  const metadata = readRecordOrUndefined(source.metadata);
  const mediaUrl =
    readText(source, 'cdnUrl') || readText(source, 'ingredientUrl');
  const credits = source.generationCredits;
  const mediaKind = readMediaKind(readText(source, 'category'), mediaUrl);
  // A failed run keeps the requested width/height but has no media to frame, so
  // only real image/video results take their own ratio; the placeholder stays
  // compact instead of a tall empty card.
  const hasFramedMedia = mediaKind === 'image' || mediaKind === 'video';

  return {
    aspectRatio: hasFramedMedia
      ? readAspectRatio(source, metadata)
      : PLACEHOLDER_ASPECT_RATIO,
    compiled: readText(source, 'generationPrompt'),
    createdAt: readDate(source, 'createdAt'),
    credits: typeof credits === 'number' ? credits : null,
    directives: readDirectives(source.generationHarness),
    enhanced: readText(prompt, 'enhanced'),
    error: readText(source, 'generationError') || readText(metadata, 'error'),
    id: readText(source, 'id'),
    kind: 'generation',
    mediaKind,
    mediaUrl,
    model: readText(source, 'modelUsed') || readText(source, 'model'),
    negative: readText(source, 'negativePrompt'),
    organizationLabel: readPerson(source.organization),
    original: readText(prompt, 'original'),
    status: readText(source, 'status'),
    userLabel: readPerson(source.user),
  };
}

/** One ledger row from a prompt that never produced media: placeholder thumbnail. */
export function toPromptView(prompt: object): GenerationView {
  const source = prompt as SourceRecord;

  return {
    aspectRatio: PLACEHOLDER_ASPECT_RATIO,
    compiled: '',
    createdAt: readDate(source, 'createdAt'),
    credits: null,
    directives: [],
    enhanced: readText(source, 'enhanced'),
    error: '',
    id: readText(source, 'id'),
    kind: 'prompt',
    mediaKind: 'none',
    mediaUrl: '',
    model: readText(source, 'model'),
    negative: '',
    organizationLabel: readPerson(source.organization),
    original: readText(source, 'original'),
    status: readText(source, 'status'),
    userLabel: readPerson(source.user),
  };
}

const CSV_HEADERS = [
  'id',
  'kind',
  'status',
  'model',
  'user',
  'organization',
  'credits',
  'created_at',
  'original',
  'enhanced',
  'compiled',
  'error',
] as const;

function escapeCsv(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  // A leading formula character is neutralized so a prompt cannot run in a spreadsheet.
  const safe = FORMULA_PREFIX_PATTERN.test(text) ? `'${text}` : text;
  return CSV_SPECIAL_CHARS_PATTERN.test(safe)
    ? `"${safe.replaceAll('"', '""')}"`
    : safe;
}

/** The displayed rows as CSV, for the subbar download. */
export function buildGenerationsCsv(rows: GenerationView[]): string {
  const lines = rows.map((row) =>
    [
      row.id,
      row.kind,
      row.status,
      row.model,
      row.userLabel,
      row.organizationLabel,
      row.credits,
      row.createdAt ?? '',
      row.original,
      row.enhanced,
      row.compiled,
      row.error,
    ]
      .map(escapeCsv)
      .join(','),
  );
  return [CSV_HEADERS.join(','), ...lines].join('\n');
}
