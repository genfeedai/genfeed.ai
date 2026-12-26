import { assembleImageGenerationBrief } from '@api/services/generation-brief/assemble-image-generation-brief';
import type { ImageGenerationBriefDispatch } from '@api/services/generation-brief/image-generation-brief-registry';
import { getImageGenerationBriefRegistryEntry } from '@api/services/generation-brief/image-generation-brief-registry';
import { assertRedactedGenerationBriefEvidence } from '@api/services/generation-brief/redact-generation-brief-evidence';
import { resolveImageGenerationBriefSupport } from '@api/services/generation-brief/resolve-image-generation-brief-support';
import { resolveImageGenerationFidelityMode } from '@api/services/generation-brief/resolve-image-generation-fidelity-mode';
import { ImageTaskModel } from '@genfeedai/contracts';
import type {
  GenerationFidelityMode,
  ImageGenerationBrief,
  ImageGenerationBriefReference,
} from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type {
  GenerationBriefPersistedEvidence,
  GenerationBriefSurface,
} from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import {
  buildGenerationBriefCompileSource,
  buildGenerationBriefExemptionSource,
} from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ServiceUnavailableException } from '@nestjs/common';

export interface RunImageGenerationBriefInput {
  avoid?: string[];
  brandingMode?: 'off' | 'brand';
  /**
   * Resolved brand-voice text. Callers gate this solely on Brand voice
   * (`resolveIsGenerationBriefBrandVoiceOn`) — it must never depend on
   * `fidelityMode`, which `avoid` terms can force to `guided` independently
   * of branding.
   */
  composition?: string;
  fidelityMode?: GenerationFidelityMode;
  height: number;
  isBrandingEnabled?: boolean;
  lighting?: string;
  model: string;
  objective: string;
  quality?: string;
  referenceIds?: string[];
  references?: readonly ImageGenerationBriefReference[];
  resolution?: string;
  scene?: string;
  seed?: number;
  subjects?: string[];
  surface: GenerationBriefSurface;
  transparentBackground?: boolean;
  visualDirection?: string;
  width: number;
}

export interface RunImageGenerationBriefResult {
  brief?: ImageGenerationBrief;
  dispatch?: ImageGenerationBriefDispatch;
  evidence: GenerationBriefPersistedEvidence;
  generationSource: string;
}

const IMAGE_TASK_MODEL_KEYS: Record<string, string> = {
  [ImageTaskModel.FAL]: MODEL_KEYS.FAL_FLUX_DEV,
  [ImageTaskModel.NANO_BANANA_2_1]: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1,
  [ImageTaskModel.LEONARDO]: MODEL_KEYS.LEONARDOAI,
  [ImageTaskModel.REPLICATE]: MODEL_KEYS.SDXL,
  [ImageTaskModel.SDXL]: MODEL_KEYS.SDXL,
};

function resolveImageGenerationBriefModelKey(model: string): string {
  return IMAGE_TASK_MODEL_KEYS[model] ?? model;
}

/**
 * Shared assemble/compile/exempt entry for every image-generation surface.
 * Callers stamp `surface` so provenance is honest even when compilation is
 * exempted. MCP and the agent conversational tool proxy `/v1/images` and
 * therefore use `studio`.
 */
export function runImageGenerationBrief(
  input: RunImageGenerationBriefInput,
): RunImageGenerationBriefResult {
  const modelKey = resolveImageGenerationBriefModelKey(input.model);
  const support = resolveImageGenerationBriefSupport(modelKey);
  if (support.kind === 'exempt') {
    return {
      evidence: assertRedactedGenerationBriefEvidence({
        compilerId: null,
        compilerVersion: null,
        modelKey: support.modelKey,
        profileId: null,
        profileVersion: null,
        reason: support.reason,
        status: 'exempted',
        surface: input.surface,
      }),
      generationSource: buildGenerationBriefExemptionSource(support.reason),
    };
  }

  const entry = getImageGenerationBriefRegistryEntry(support.modelKey);
  if (!entry) {
    throw new ServiceUnavailableException(
      `Generation brief compiler configuration is unavailable for model "${support.modelKey}".`,
    );
  }

  // Operator-supplied avoid terms are independent of brand styling. They must
  // remain active even when branding is off so compilers with a native
  // negative-prompt field can preserve them at dispatch.
  const fidelityMode =
    input.fidelityMode ??
    (input.avoid?.some((value) => value.trim().length > 0)
      ? 'guided'
      : resolveImageGenerationFidelityMode({
          brandingMode: input.brandingMode,
          isBrandingEnabled: input.isBrandingEnabled,
        }));
  const brief = assembleImageGenerationBrief({
    avoid: input.avoid,
    composition: input.composition,
    fidelityMode,
    height: input.height,
    lighting: input.lighting,
    objective: input.objective,
    quality: input.quality,
    referenceIds: input.referenceIds,
    references: input.references,
    resolution: input.resolution,
    scene: input.scene,
    subjects: input.subjects,
    transparentBackground: input.transparentBackground,
    visualDirection: input.visualDirection,
    visualDirectionSource: 'user',
    width: input.width,
  });
  const compiled = entry.compile({
    brief,
    modelKey: support.modelKey,
    seed: input.seed,
  });

  return {
    brief: compiled.brief,
    dispatch: compiled.dispatch,
    evidence: assertRedactedGenerationBriefEvidence({
      ...compiled.evidence,
      surface: input.surface,
    }),
    generationSource: buildGenerationBriefCompileSource({
      compilerId: entry.compilerId,
      compilerVersion: entry.compilerVersion,
      profileId: entry.profileId,
      profileVersion: entry.profileVersion,
    }),
  };
}
