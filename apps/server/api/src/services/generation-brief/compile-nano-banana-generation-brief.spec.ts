import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileNanoBananaGenerationBrief } from '@api/services/generation-brief/compile-nano-banana-generation-brief';
import { GenerationBriefCompileError } from '@api/services/generation-brief/generation-brief-compile.error';
import { assertRedactedGenerationBriefEvidence } from '@api/services/generation-brief/redact-generation-brief-evidence';
import { imageGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { nanoBananaDispatchSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

const fixturesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'nano-banana',
);

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixturesDir, name), 'utf8'));
}

const NANO_BANANA_MODEL_KEY = MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA;

describe('compileNanoBananaGenerationBrief', () => {
  it('locks the unbranded Nano Banana mapping and defaults', () => {
    const brief = imageGenerationBriefSchema.parse(
      readFixture('unbranded.input.json'),
    );
    const expectedDispatch = nanoBananaDispatchSchema.parse(
      readFixture('unbranded.dispatch.json'),
    );

    const result = compileNanoBananaGenerationBrief({
      brief,
      modelKey: NANO_BANANA_MODEL_KEY,
    });

    expect(result.dispatch).toEqual(expectedDispatch);
    expect(result.evidence.modelKey).toBe(NANO_BANANA_MODEL_KEY);
    expect(result.evidence.compilerId).toBe('nano-banana-image-compiler');
    expect(result.evidence.profileId).toBe('nano-banana-capability');
    expect(assertRedactedGenerationBriefEvidence(result.evidence)).toEqual(
      result.evidence,
    );
    expect(result.evidence).not.toHaveProperty('prompt');
    expect(result.evidence).not.toHaveProperty('dispatch');
  });

  it('locks the guided Nano Banana mapping, includes the reference and omits the unsupported negative prompt', () => {
    const brief = imageGenerationBriefSchema.parse(
      readFixture('guided.input.json'),
    );
    const expectedDispatch = nanoBananaDispatchSchema.parse(
      readFixture('guided.dispatch.json'),
    );

    const result = compileNanoBananaGenerationBrief({
      brief,
      modelKey: NANO_BANANA_MODEL_KEY,
    });

    expect(result.dispatch).toEqual(expectedDispatch);
    expect(result.evidence.omittedSignals).toEqual([
      {
        field: 'constraints.avoid',
        reason: 'Nano Banana has no native negative-prompt field.',
      },
    ]);
    expect(result.evidence.referenceAssetIds).toEqual(['asset_product_123']);
    expect(result.evidence.output.hasSeed).toBe(false);
    expect(JSON.stringify(result.evidence)).not.toContain(
      'Approved product packshot',
    );
    expect(assertRedactedGenerationBriefEvidence(result.evidence)).toEqual(
      result.evidence,
    );
  });

  it('dispatches the requested aspect ratio', () => {
    // Without aspect_ratio in the dispatch the provider picks its own ratio, so
    // a 1:1 request came back 3:4 or 16:9 (issue #12746).
    const brief = imageGenerationBriefSchema.parse({
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: { aspectRatio: '1:1', height: 1024, width: 1024 },
      version: 1,
    });

    const { dispatch } = compileNanoBananaGenerationBrief({
      brief,
      modelKey: NANO_BANANA_MODEL_KEY,
    });

    expect(dispatch.aspect_ratio).toBe('1:1');
  });

  it('ignores avoid constraints when fidelity is off', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [
        { kind: 'avoid', required: false, value: 'busy backgrounds' },
      ],
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: { aspectRatio: '16:9' },
      version: 1,
    });

    const result = compileNanoBananaGenerationBrief({
      brief,
      modelKey: NANO_BANANA_MODEL_KEY,
    });

    expect(result.dispatch.prompt).toBe('a sunset over the ocean');
    expect(result.evidence.omittedSignals).toEqual([]);
  });

  it('rejects strict required signals Nano Banana cannot honor', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [
        { kind: 'avoid', required: true, value: 'busy backgrounds' },
      ],
      fidelityMode: 'strict',
      intent: { objective: 'Create a launch image for the new bottle' },
      mediaKind: 'image',
      output: {},
      references: [{ assetId: 'asset_product_123', role: 'product' }],
      version: 1,
    });

    expect(() =>
      compileNanoBananaGenerationBrief({
        brief,
        modelKey: NANO_BANANA_MODEL_KEY,
      }),
    ).toThrow(GenerationBriefCompileError);
  });

  it('rejects an unregistered model key', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: {},
      version: 1,
    });

    expect(() =>
      compileNanoBananaGenerationBrief({
        brief,
        modelKey: 'google/nano-banana-9',
      }),
    ).toThrow(GenerationBriefCompileError);
  });

  it('does not mutate the normalized brief', () => {
    const brief = imageGenerationBriefSchema.parse(
      readFixture('unbranded.input.json'),
    );
    const original = structuredClone(brief);

    compileNanoBananaGenerationBrief({
      brief,
      modelKey: NANO_BANANA_MODEL_KEY,
    });

    expect(brief).toEqual(original);
  });
});
