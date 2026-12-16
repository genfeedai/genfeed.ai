import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import {
  buildImageBriefDirection,
  buildImageBriefRunInput,
  buildImageDirection,
  requestBrandLayer,
  resolveRawImageDispatchPrompt,
} from '@api/collections/images/services/image-generation-direction.util';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';

describe('buildImageDirection', () => {
  it('humanizes Studio slugs into locked slots and binding enhancer direction lines', () => {
    const direction = buildImageDirection({
      camera: 'close-up',
      intent: 'Founder launch hero',
      lens: '85mm',
      lighting: 'golden-hour',
      scene: 'coffee-shop',
      style: '3d-animated',
    });

    expect(direction.lockedSlots).toEqual({
      camera: 'close up',
      intent: 'Founder launch hero',
      lens: '85mm',
      lighting: 'golden hour',
      scene: 'coffee shop',
      style: '3D animated',
    });
    expect(direction.enhancer.lines).toEqual([
      'Setting: coffee shop',
      'Camera: close up, 85mm',
      'Lighting: golden hour',
      'Style: 3D animated',
    ]);
  });
});

describe('buildImageBriefDirection', () => {
  it('joins the subject with its action and the style with the mood', () => {
    expect(
      buildImageBriefDirection(
        {
          action: 'walking through rain',
          mood: 'melancholy',
          style: 'cinematic',
          subject: 'a courier',
        },
        'Neon street at night',
      ),
    ).toEqual({
      composition: '',
      subjects: ['a courier walking through rain'],
      visualDirection: 'cinematic, melancholy mood',
    });
  });

  it('leaves out what the objective already says', () => {
    expect(
      buildImageBriefDirection(
        { action: 'walking', mood: 'calm', subject: 'A courier' },
        'A courier at dusk, calm and quiet',
      ),
    ).toEqual({ composition: '', subjects: ['walking'] });
  });

  it('returns nothing when no pick was made', () => {
    expect(buildImageBriefDirection({}, 'a lake')).toEqual({ composition: '' });
  });

  it('joins the camera and lens as the composition', () => {
    expect(
      buildImageBriefDirection(
        { camera: ' low angle ', lens: '35mm' },
        'a lake',
      ).composition,
    ).toBe('low angle, 35mm');
  });

  it('keeps the style on its own', () => {
    expect(
      buildImageBriefDirection({ style: ' realistic ' }, 'a lake'),
    ).toEqual({ composition: '', visualDirection: 'realistic' });
  });
});

describe('buildImageBriefRunInput', () => {
  it('carries the requested resolution and transparent background into the brief', () => {
    const input = buildImageBriefRunInput({
      createImageDto: {
        resolution: '2K',
        text: 'a logo',
        transparentBackground: true,
      } as unknown as CreateImageDto,
      generationHarness: {
        enhancedPrompt: 'a logo',
        status: 'skipped',
      } as unknown as Parameters<
        typeof buildImageBriefRunInput
      >[0]['generationHarness'],
      height: 1024,
      model: 'google/nano-banana-3',
      referenceIds: [],
      width: 1024,
    });

    expect(input.resolution).toBe('2K');
    expect(input.transparentBackground).toBe(true);
  });
});

describe('requestBrandLayer', () => {
  const harness = () =>
    ({
      enhancedPrompt: 'A croissant on a hillside',
      originalPrompt: 'croissant',
    }) as GenerationHarnessReceipt;

  it('asks for a clean picture without telling the model the headline', () => {
    const receipt = harness();
    requestBrandLayer(receipt, { headline: ' Open on Sunday ', logo: true });

    expect(receipt.brandLayer).toEqual({
      headline: 'Open on Sunday',
      logo: true,
      status: 'pending',
      version: 1,
    });
    for (const prompt of [
      receipt.enhancedPrompt,
      resolveRawImageDispatchPrompt(receipt),
    ]) {
      expect(prompt).toContain('no logos, no lettering and no watermark');
      expect(prompt).toContain('lower third');
      expect(prompt).toContain('top corners');
      expect(prompt).not.toContain('Open on Sunday');
    }
  });

  it('keeps the corners clear for a logo on its own', () => {
    const receipt = harness();
    requestBrandLayer(receipt, { logo: true });

    expect(receipt.enhancedPrompt).toContain('Keep the corners calm');
    expect(receipt.enhancedPrompt).not.toContain('lower third');
  });

  it.each([undefined, {}, { logo: false }, { headline: '  ' }])(
    'changes nothing when no layer is asked for: %j',
    (request) => {
      const receipt = harness();
      requestBrandLayer(receipt, request);

      expect(receipt).toEqual(harness());
      expect(resolveRawImageDispatchPrompt(receipt)).toBe('croissant');
    },
  );
});
