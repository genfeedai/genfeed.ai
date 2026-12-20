import {
  ManagedInferenceOperation,
  ManagedInferenceProvider,
} from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import { managedInferenceQuoteInput } from '@api/endpoints/v1/managed-inference/managed-inference-quote-input.util';

const quoteInput = (
  input: Record<string, unknown>,
  {
    model = 'fal-ai/flux/dev',
    provider = ManagedInferenceProvider.FAL,
  }: { model?: string; provider?: ManagedInferenceProvider } = {},
) =>
  managedInferenceQuoteInput(
    { input, model, operation: ManagedInferenceOperation.IMAGE, provider },
    'org-1',
  );

describe('managedInferenceQuoteInput', () => {
  it.each([
    { input: {}, outputs: 1 },
    { input: { num_images: 4 }, outputs: 4 },
    { input: { num_outputs: '2' }, outputs: 2 },
    { input: { num_images: 1, num_outputs: 3 }, outputs: 3 },
    { input: { max_images: 1 }, outputs: 1 },
  ])('counts $outputs outputs for $input', ({ input, outputs }) => {
    expect(quoteInput(input).outputs).toBe(outputs);
  });

  it.each([
    { num_images: 0 },
    { num_images: -1 },
    { num_images: 1.5 },
    { num_images: 'many' },
    { num_images: [1] },
    { num_images: 10_001 },
    { max_images: 4 },
    { duration: 5, num_frames: 400 },
    { duration: 1, seconds: 10 },
    { image_size: { height: 0, width: 512 } },
  ])('refuses %j', (input) => {
    expect(() => quoteInput(input)).toThrow(
      expect.objectContaining({ status: 400 }),
    );
  });

  it('reads the size only from the field fal obeys', () => {
    const image_size = { height: 512, width: 768 };
    const input = { height: 64, image_size, width: 64 };

    expect(quoteInput(input)).toMatchObject({
      height: 512,
      providerInput: { image_size },
      width: 768,
    });
    expect(quoteInput(input).providerInput).toEqual({ image_size });
    expect(
      quoteInput(input, { provider: ManagedInferenceProvider.REPLICATE }),
    ).not.toHaveProperty('height');
    expect(quoteInput({ image_size: 'square_hd' })).not.toHaveProperty('width');
  });

  it('drops names only our own rates use and leaves the request as it was', () => {
    const input = {
      framesPerSecond: 1,
      generate_audio: true,
      generate_audio_switch: false,
      resolution: '1080p',
    };

    expect(quoteInput(input).providerInput).toEqual({
      generate_audio: true,
      resolution: '1080p',
    });
    expect(input.framesPerSecond).toBe(1);
  });

  it.each([
    'bytedance/video-upscaler',
    'fal-ai/elevenlabs/music',
    'fal-ai/sync-lipsync/v2',
    'kwaivgi/kling-avatar-v2',
    'kwaivgi/kling-v3-motion-control',
    'luma/reframe-video',
  ])('refuses %s, priced by a source file nobody measured', (model) => {
    expect(() => quoteInput({ duration: 1 }, { model })).toThrow(
      'is not available through managed inference',
    );
  });
});
