import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

/**
 * An organization can switch off image, video or music generation. A file that
 * submits such work to a provider must ask `assertGenerationKindAllowed` first,
 * or be listed here with the caller that asks for it. Without this guard a new
 * provider call would quietly ignore the switch.
 */

const API_ROOT = 'apps/server/api/src/';
const INCLUDE_GLOBS = [`${API_ROOT}**/*.ts`];
const IGNORE_GLOBS = [
  '**/*.spec.ts',
  '**/*.testing.ts',
  '**/*.fixture.ts',
  '**/node_modules/**',
  '**/dist/**',
];

const GATE = /\bassertGenerationKindAllowed\s*\(/u;

const PROVIDER =
  '(?:argil|avatarProvider|beatapi|fal|fliq|hedra|heygen|heygenVideoTools|higgsField|klingAi|leonardoAi|managedInference|managedInferenceClient|managedInferenceRuntime|mureka|opusPro|provider|replicate|\\w*ProviderRegistry)(?:Service)?';
const SUBMIT =
  '(?!generateText(?:Completion|Embedding)|generateStructuredText|generateSpeech|generateManagedVoice)(?:generate\\w*|queueGenerate\\w*|submit\\w*|runModel|run|enhanceVideo|createLiveAvatar|reworkImage)';
const SUBMISSION = new RegExp(
  `\\b${PROVIDER}!?\\??\\s*\\.\\s*${SUBMIT}\\s*\\(`,
  'giu',
);

export type GenerationKindGate = { file: string; reason: string };

/** Submissions whose caller already asked, or that make none of the kinds. */
export const GATED_BY_CALLER: GenerationKindGate[] = [
  {
    file: `${API_ROOT}collections/images/services/image-generation-provider-dispatch.service.ts`,
    reason:
      'ImageGenerationService asks, through its admission service, before it dispatches.',
  },
  {
    file: `${API_ROOT}collections/videos/services/batch-interpolation-billing.service.ts`,
    reason: 'BatchInterpolationController asks before it plans the pairs.',
  },
  {
    file: `${API_ROOT}collections/workflows/utils/story-audio.ts`,
    reason:
      'The story.generate-song step asks; the other caller fills guest orders, which have no switches.',
  },
  {
    file: `${API_ROOT}endpoints/v1/models3d/services/models3d-build.service.ts`,
    reason: 'Makes 3D models, which have no switch.',
  },
  {
    file: `${API_ROOT}endpoints/v1/models3d/services/models3d.service.ts`,
    reason: 'Makes 3D models, which have no switch.',
  },
  {
    file: `${API_ROOT}services/media-generation/replicate-backup.ts`,
    reason:
      'AiInfluencerService and StepExecutorService ask before the fal request this repeats.',
  },
  {
    file: `${API_ROOT}services/media-generation/media-generation.service.ts`,
    reason: 'Fills guest event orders, which belong to no organization.',
  },
];

export type GenerationKindViolation = { file: string; line: number };

export type GenerationKindGateOptions = {
  gatedByCaller?: GenerationKindGate[];
  rootDir?: string;
};

/**
 * Provider clients and adapters define the submissions. What starts work is
 * whoever calls them: a service, a workflow step or a controller.
 */
function isProviderClient(file: string): boolean {
  return (
    file.includes('/providers/') ||
    (file.startsWith(`${API_ROOT}services/integrations/`) &&
      !file.includes('/controllers/'))
  );
}

export function checkGenerationKindGates({
  gatedByCaller = GATED_BY_CALLER,
  rootDir = process.cwd(),
}: GenerationKindGateOptions = {}): GenerationKindViolation[] {
  const listed = new Set(gatedByCaller.map(({ file }) => file));
  return globSync(INCLUDE_GLOBS, {
    cwd: rootDir,
    ignore: IGNORE_GLOBS,
    nodir: true,
  })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => !isProviderClient(file) && !listed.has(file))
    .sort((left, right) => left.localeCompare(right))
    .flatMap((file) => {
      const source = readFileSync(path.join(rootDir, file), 'utf8');
      if (GATE.test(source)) return [];
      return [...source.matchAll(SUBMISSION)].map(({ index }) => ({
        file,
        line: source.slice(0, index).split('\n').length,
      }));
    });
}

/** Entries for files that no longer submit anything, or now ask themselves. */
export function findStaleGenerationKindGates(
  options: GenerationKindGateOptions = {},
): GenerationKindGate[] {
  const unlisted = checkGenerationKindGates({ ...options, gatedByCaller: [] });
  return (options.gatedByCaller ?? GATED_BY_CALLER).filter(
    (entry) => !unlisted.some(({ file }) => file === entry.file),
  );
}

if (import.meta.main) {
  const violations = checkGenerationKindGates();
  const stale = findStaleGenerationKindGates();
  for (const { file, line } of violations) {
    console.error(
      `- ${file}:${line}: ask GenerationKindAccessService.assertGenerationKindAllowed before this provider submission.`,
    );
  }
  for (const { file } of stale) {
    console.error(`- ${file}: stale entry in GATED_BY_CALLER; remove it.`);
  }
  if (violations.length > 0 || stale.length > 0) process.exit(1);
  console.log('Generation kind gates passed.');
}
