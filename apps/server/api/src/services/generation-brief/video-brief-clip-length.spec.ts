import { runVideoGenerationBrief } from '@api/services/generation-brief';
import { ModelCategory } from '@genfeedai/contracts';
import {
  getModelCatalogForDeployment,
  getModelDurations,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

const FIRST_FRAME = [{ assetId: 'frame', role: 'first_frame' as const }];
/** Longest single clip the brief may dispatch; longer rows plan their shots. */
const PLANNED_FROM_SECONDS = 60;

const models = getModelCatalogForDeployment(true)
  .filter((model) => model.category === ModelCategory.VIDEO)
  .map((model) => ({
    key: model.key,
    longest: Math.max(0, ...getModelDurations(model.key)),
  }))
  .filter(({ longest }) => longest > 0 && longest < PLANNED_FROM_SECONDS);

function dispatchedSeconds(model: string, durationSeconds: number) {
  const run = (references: typeof FIRST_FRAME) =>
    runVideoGenerationBrief({
      durationSeconds,
      height: 720,
      model,
      objective: 'A long walk',
      references,
      surface: 'studio',
      width: 1280,
    }).dispatch;
  let dispatch: Record<string, unknown> | undefined;
  try {
    dispatch = run([]);
  } catch {
    dispatch = run(FIRST_FRAME);
  }
  return dispatch?.duration ?? dispatch?.seconds;
}

describe('video brief clip length', () => {
  it.each(models)(
    'dispatches the $longest s clip $key is listed for',
    ({ key, longest }) => {
      expect(Number(dispatchedSeconds(key, longest))).toBe(longest);
    },
  );
});
