import { describe, expect, it } from 'vitest';
import { SystemModelPinStatus } from '../enums/model.enum';
import { LLM_DEFAULTS } from './agent-chat-models.constant';
import { UNIFIED_MODEL_CATALOG } from './model-catalog.constant';
import {
  getSystemModelKeysByStatus,
  getSystemModelPins,
  getSystemModelStatus,
  SYSTEM_MODEL_PINS,
  SYSTEM_PINNED_MODEL_KEYS,
} from './system-model-pins.constant';

/**
 * Keys the system pins that the catalog does not seed yet. Each one shows on the
 * Models page as "Not in catalog". Remove a key here once it is seeded; the
 * test below fails when a key listed here is seeded or one is missing.
 */
const UNSEEDED_PINNED_KEYS = [
  'cjwbw/demucs',
  'gemini-3.1-flash-image',
  'gemini-omni-1.2-flash',
  'grok-imagine-image-2.0',
  'grok-imagine-video-1.5',
  'kling-v2',
  'mureka-9',
  'openai/whisper',
  'stability-ai/sdxl',
  'victor-upmeet/whisperx',
];

describe('SYSTEM_MODEL_PINS', () => {
  it('uses the active Lite model for new extension reply images', () => {
    const pin = SYSTEM_MODEL_PINS.find((entry) => entry.id === 'extension');
    expect(pin).toMatchObject({
      modelKey: 'google/nano-banana-2-lite',
      status: SystemModelPinStatus.CURRENT,
    });
    expect(
      UNIFIED_MODEL_CATALOG.find((entry) => entry.key === pin?.modelKey),
    ).toMatchObject({ isActive: true, isPublic: true });
  });
  it('gives every pin a unique id', () => {
    const ids = SYSTEM_MODEL_PINS.map((pin) => pin.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('follows the text roles in LLM_DEFAULTS', () => {
    const textKeys = SYSTEM_MODEL_PINS.filter((pin) => pin.area === 'Text').map(
      (pin) => pin.modelKey,
    );
    expect([...new Set(textKeys)].sort()).toEqual(
      [...new Set(Object.values(LLM_DEFAULTS))].sort(),
    );
  });

  it('names a source file without a line number', () => {
    for (const pin of SYSTEM_MODEL_PINS) {
      expect(pin.pinnedIn).not.toMatch(/:\d/);
    }
  });

  it('lists exactly the pinned keys the catalog does not seed', () => {
    const seeded = new Set(UNIFIED_MODEL_CATALOG.map((entry) => entry.key));
    const unseeded = SYSTEM_PINNED_MODEL_KEYS.filter((key) => !seeded.has(key));
    expect(unseeded.sort()).toEqual([...UNSEEDED_PINNED_KEYS].sort());
  });

  it('shows the most urgent status when a model has several pins', () => {
    const key = SYSTEM_MODEL_PINS.find(
      (pin) => getSystemModelPins(pin.modelKey).length > 1,
    )?.modelKey;
    expect(key).toBeDefined();
    const statuses = getSystemModelPins(key as string).map((p) => p.status);
    const expected = [
      SystemModelPinStatus.UPGRADE,
      SystemModelPinStatus.REVIEW,
      SystemModelPinStatus.UNVERIFIED,
      SystemModelPinStatus.CURRENT,
    ].find((status) => statuses.includes(status));
    expect(getSystemModelStatus(key as string)).toBe(expected);
  });

  it('returns no status for a model the system does not pin', () => {
    expect(getSystemModelStatus('not-a-model')).toBeNull();
  });

  it('finds keys by status', () => {
    const upgrade = getSystemModelKeysByStatus([SystemModelPinStatus.UPGRADE]);
    expect(upgrade).not.toContain('google/imagen-4');
    expect(getSystemModelPins('minimax/h3')).toContainEqual(
      expect.objectContaining({
        id: 'cli-video',
        status: SystemModelPinStatus.CURRENT,
      }),
    );
    expect(getSystemModelPins('gemini-omni-1.2-flash')).toHaveLength(1);
    expect(
      upgrade.every((key) => getSystemModelStatus(key) === 'upgrade'),
    ).toBe(true);
  });
});
