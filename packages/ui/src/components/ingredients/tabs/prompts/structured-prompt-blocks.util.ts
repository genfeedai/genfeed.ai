import type {
  CanonicalStructuredPrompt,
  StructuredPromptAssetType,
  StructuredPromptSlotProvenance,
  StructuredPromptSlotSource,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';

/** How each author of a prompt part or term is badged. */
export const SLOT_SOURCE_BADGE_VARIANT: Record<
  StructuredPromptSlotSource,
  'default' | 'secondary' | 'outline'
> = {
  brand: 'secondary',
  enhanced: 'outline',
  user: 'default',
};

export interface HumanStructuredPromptSection {
  key: string;
  heading: string;
  value: string;
  source?: StructuredPromptSlotSource;
}

export interface HumanStructuredPromptView {
  assetType: StructuredPromptAssetType;
  sections: HumanStructuredPromptSection[];
  text: string;
}

export interface HumanStructuredPromptDiffRow {
  key: string;
  heading: string;
  before?: string;
  after?: string;
  status: 'added' | 'changed' | 'removed' | 'unchanged';
}

function cleanText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function joinPair(a?: string, b?: string): string | undefined {
  const parts = [cleanText(a), cleanText(b)].filter((part): part is string =>
    Boolean(part),
  );
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function joinList(items?: readonly string[]): string | undefined {
  if (!items?.length) return undefined;
  const cleaned = items
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return cleaned.length > 0 ? cleaned.join(', ') : undefined;
}

function pickSource(
  provenance: StructuredPromptSlotProvenance | undefined,
  keys: readonly string[],
): StructuredPromptSlotSource | undefined {
  if (!provenance) return undefined;
  for (const key of keys) {
    if (provenance[key] === 'user') return 'user';
  }
  for (const key of keys) {
    if (provenance[key] === 'brand') return 'brand';
  }
  for (const key of keys) {
    if (provenance[key]) return provenance[key];
  }
  return undefined;
}

/**
 * Format a canonical structured prompt into scannable ALL-CAPS category blocks
 * for UI receipts, copy-paste, and run-to-run diffs. Matches the canonical
 * section headings and ordering in `@genfeedai/harness`.
 */
export function formatHumanStructuredPrompt(
  prompt: CanonicalStructuredPrompt,
  provenance?: StructuredPromptSlotProvenance,
): HumanStructuredPromptView {
  const sections: HumanStructuredPromptSection[] = [];

  const push = (
    key: string,
    heading: string,
    value: string | undefined,
    sourceKeys: readonly string[] = [key],
  ) => {
    if (!value) return;
    const source = pickSource(provenance, sourceKeys);
    sections.push({
      heading,
      key,
      ...(source ? { source } : {}),
      value,
    });
  };

  switch (prompt.assetType) {
    case 'image':
      push('intent', 'INTENT', cleanText(prompt.intent));
      push('subject', 'SUBJECT', cleanText(prompt.subject));
      push('action', 'ACTION', cleanText(prompt.action));
      push('scene', 'SCENE', cleanText(prompt.scene));
      push('camera', 'CAMERA', joinPair(prompt.camera, prompt.lens), [
        'camera',
        'lens',
      ]);
      push('lighting', 'LIGHTING', cleanText(prompt.lighting));
      push('styleMood', 'STYLE & MOOD', joinPair(prompt.style, prompt.mood), [
        'style',
        'mood',
      ]);
      push('theme', 'THEME', cleanText(prompt.theme));
      push('visibleText', 'VISIBLE TEXT', cleanText(prompt.visibleText));
      push('avoid', 'AVOID', joinList(prompt.avoid));
      break;
    case 'video':
      push('intent', 'INTENT', cleanText(prompt.intent));
      push('subject', 'SUBJECT', cleanText(prompt.subject));
      push('action', 'ACTION', cleanText(prompt.action));
      push('scene', 'SCENE', cleanText(prompt.scene));
      push('camera', 'CAMERA', joinPair(prompt.camera, prompt.lens), [
        'camera',
        'lens',
      ]);
      push(
        'cameraMovement',
        'CAMERA MOVEMENT',
        cleanText(prompt.cameraMovement),
      );
      push('pacing', 'PACING', cleanText(prompt.pacing));
      push('lighting', 'LIGHTING', cleanText(prompt.lighting));
      push('styleMood', 'STYLE & MOOD', joinPair(prompt.style, prompt.mood), [
        'style',
        'mood',
      ]);
      push('theme', 'THEME', cleanText(prompt.theme));
      push('sounds', 'AUDIO', joinList(prompt.sounds));
      push('speech', 'SPEECH', cleanText(prompt.speech));
      push('avoid', 'AVOID', joinList(prompt.avoid));
      break;
    case 'music':
      push('intent', 'INTENT', cleanText(prompt.intent));
      push('genre', 'GENRE', cleanText(prompt.genre));
      push('mood', 'MOOD', cleanText(prompt.mood));
      push('tempo', 'TEMPO', cleanText(prompt.tempo));
      push('instruments', 'INSTRUMENTS', joinList(prompt.instruments));
      push('structure', 'STRUCTURE', cleanText(prompt.structure));
      push('vocals', 'VOCALS', cleanText(prompt.vocals));
      push('avoid', 'AVOID', joinList(prompt.avoid));
      break;
    case 'voice':
      push('intent', 'INTENT', cleanText(prompt.intent));
      push(
        'mode',
        'MODE',
        prompt.isVerbatim !== false ? 'Verbatim' : 'Enhanced',
      );
      push('script', 'SCRIPT', prompt.script ? prompt.script : undefined);
      push('delivery', 'DELIVERY', cleanText(prompt.delivery));
      push('pacing', 'PACING', cleanText(prompt.pacing));
      push('emphasis', 'EMPHASIS', joinList(prompt.emphasis));
      break;
  }

  const text = sections
    .map((section) => `${section.heading}\n${section.value}`)
    .join('\n\n');

  return {
    assetType: prompt.assetType,
    sections,
    text,
  };
}

/**
 * Compare two canonical structured prompts section-by-section for run-to-run
 * diffs in Studio Inspector and eval views.
 */
export function diffHumanStructuredPromptSections(
  before: CanonicalStructuredPrompt,
  after: CanonicalStructuredPrompt,
): HumanStructuredPromptDiffRow[] {
  const left = formatHumanStructuredPrompt(before).sections;
  const right = formatHumanStructuredPrompt(after).sections;
  const leftMap = new Map(left.map((section) => [section.key, section]));
  const rightMap = new Map(right.map((section) => [section.key, section]));
  const orderedKeys = [...new Set([...leftMap.keys(), ...rightMap.keys()])];

  return orderedKeys.map((key) => {
    const prev = leftMap.get(key);
    const next = rightMap.get(key);
    const heading = next?.heading ?? prev?.heading ?? key.toUpperCase();
    if (!prev && next) {
      return { after: next.value, heading, key, status: 'added' };
    }
    if (prev && !next) {
      return { before: prev.value, heading, key, status: 'removed' };
    }
    if (prev && next && prev.value !== next.value) {
      return {
        after: next.value,
        before: prev.value,
        heading,
        key,
        status: 'changed',
      };
    }
    return {
      after: next?.value,
      before: prev?.value,
      heading,
      key,
      status: 'unchanged',
    };
  });
}
