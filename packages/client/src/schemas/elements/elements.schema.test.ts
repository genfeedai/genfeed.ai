import {
  elementBlacklistSchema,
  elementPresetSchema,
  elementSimpleSchema,
  elementSoundSchema,
  elementStyleSchema,
  getElementSchema,
} from '@genfeedai/client/schemas/elements/element.schema';
import { modelSchema } from '@genfeedai/client/schemas/elements/model.schema';
import { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

describe('element schemas', () => {
  describe('elementSimpleSchema', () => {
    it('accepts valid', () => {
      expect(
        elementSimpleSchema.safeParse({ key: 'my-key', label: 'Label' })
          .success,
      ).toBe(true);
    });

    it('rejects empty key', () => {
      expect(
        elementSimpleSchema.safeParse({ key: '', label: 'L' }).success,
      ).toBe(false);
    });

    it('rejects uppercase key', () => {
      expect(
        elementSimpleSchema.safeParse({ key: 'BadKey', label: 'L' }).success,
      ).toBe(false);
    });

    it('rejects empty label', () => {
      expect(
        elementSimpleSchema.safeParse({ key: 'k', label: '' }).success,
      ).toBe(false);
    });
  });

  describe('elementPresetSchema', () => {
    it('accepts absent JSON:API controls without turning them into invalid form values', () => {
      const output = elementPresetSchema.parse({
        category: ModelCategory.IMAGE,
        isActive: true,
        key: 'preset',
        label: 'Preset',
        duration: null,
        camera: null,
        lighting: null,
      });
      expect(output.duration).toBeUndefined();
      expect(output.camera).toBeUndefined();
    });
    it('preserves editable prompt and generation settings through form validation', () => {
      const input = {
        category: ModelCategory.VIDEO,
        isActive: false,
        key: 'studio-animation',
        label: 'Campaign animation',
        prompt: 'Animate the campaign',
        aspectRatio: '9:16',
        duration: 8,
        promptTemplate: 'video-default',
        camera: 'wide',
        cameraMovement: 'pan',
        lens: '35mm',
        lighting: 'soft',
        mood: 'joyful',
        scene: 'park',
        style: 'watercolor',
      };
      expect(elementPresetSchema.parse(input)).toEqual(input);
    });
    it.each([0, -1, Number.POSITIVE_INFINITY, 3601])(
      'rejects an invalid duration %s',
      (duration) => {
        expect(
          elementPresetSchema.safeParse({
            category: ModelCategory.VIDEO,
            isActive: true,
            key: 'p',
            label: 'Preset',
            duration,
          }).success,
        ).toBe(false);
      },
    );
    it('accepts valid preset', () => {
      expect(
        elementPresetSchema.safeParse({
          category: ModelCategory.IMAGE,
          isActive: true,
          key: 'p-1',
          label: 'P',
        }).success,
      ).toBe(true);
    });
  });

  describe('elementStyleSchema', () => {
    it('accepts valid style', () => {
      expect(
        elementStyleSchema.safeParse({ key: 's-1', label: 'S' }).success,
      ).toBe(true);
    });
  });

  describe('elementBlacklistSchema', () => {
    it('accepts valid', () => {
      expect(
        elementBlacklistSchema.safeParse({
          isActive: true,
          isDefault: false,
          key: 'b-1',
          label: 'B',
        }).success,
      ).toBe(true);
    });
  });

  describe('elementSoundSchema', () => {
    it('accepts valid', () => {
      expect(
        elementSoundSchema.safeParse({ key: 'snd-1', label: 'Sound' }).success,
      ).toBe(true);
    });
  });

  describe('getElementSchema', () => {
    it('returns correct schema for each type', () => {
      expect(getElementSchema('preset')).toBe(elementPresetSchema);
      expect(getElementSchema('style')).toBe(elementStyleSchema);
      expect(getElementSchema('blacklist')).toBe(elementBlacklistSchema);
      expect(getElementSchema('sound')).toBe(elementSoundSchema);
      expect(getElementSchema('mood')).toBe(elementSimpleSchema);
      expect(getElementSchema('camera')).toBe(elementSimpleSchema);
      expect(getElementSchema('font-family')).toBe(elementSimpleSchema);
      expect(getElementSchema('lens')).toBe(elementSimpleSchema);
      expect(getElementSchema('lighting')).toBe(elementSimpleSchema);
      expect(getElementSchema('camera-movement')).toBe(elementSimpleSchema);
    });

    it('returns base schema for unknown type', () => {
      expect(
        getElementSchema('unknown' as Parameters<typeof getElementSchema>[0]),
      ).toBe(elementSimpleSchema);
    });
  });

  describe('modelSchema', () => {
    it('accepts valid model', () => {
      expect(
        modelSchema.safeParse({
          category: ModelCategory.IMAGE,
          cost: 0,
          key: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3,
          label: 'Imagen 3',
          provider: ModelProvider.REPLICATE,
        }).success,
      ).toBe(true);
    });

    it('rejects negative cost', () => {
      expect(
        modelSchema.safeParse({
          category: ModelCategory.IMAGE,
          cost: -1,
          key: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3,
          label: 'L',
          provider: ModelProvider.REPLICATE,
        }).success,
      ).toBe(false);
    });

    it('rejects empty label', () => {
      expect(
        modelSchema.safeParse({
          category: ModelCategory.IMAGE,
          cost: 0,
          key: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3,
          label: '',
          provider: ModelProvider.REPLICATE,
        }).success,
      ).toBe(false);
    });
  });
});
