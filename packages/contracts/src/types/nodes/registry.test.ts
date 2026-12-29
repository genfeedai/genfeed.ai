import { describe, expect, it } from 'vitest';
import { MINIMAX_H3_CAPABILITY_PROFILE } from '../../api-types/contracts/video-generation-capability-profile.contract';
import { UNIFIED_MODEL_CATALOG } from '../../constants/model-catalog.constant';
import type { VideoGenNodeData } from './ai-nodes';
import { NODE_DEFINITIONS } from './registry';

describe('new video nodes', () => {
  it('starts on an active 2K video model that supports sound and frame inputs', () => {
    const defaults: Partial<VideoGenNodeData> = {
      aspectRatio: '16:9',
      duration: 8,
      generateAudio: true,
      model: 'minimax/h3',
      resolution: '2K',
    };
    expect(NODE_DEFINITIONS.videoGen.defaultData).toMatchObject(defaults);
    expect(
      UNIFIED_MODEL_CATALOG.find((row) => row.key === defaults.model),
    ).toMatchObject({
      category: 'video',
      isActive: true,
      isPublic: true,
      provider: 'replicate',
    });
    const profile = MINIMAX_H3_CAPABILITY_PROFILE;
    expect(profile.modelKey).toBe(defaults.model);
    expect(profile.defaults.resolution).toBe(defaults.resolution);
    expect(profile.audio.supported).toBe(defaults.generateAudio);
    expect(profile.references.roles).toEqual(
      expect.arrayContaining(['first_frame', 'last_frame', 'character']),
    );
  });
});
