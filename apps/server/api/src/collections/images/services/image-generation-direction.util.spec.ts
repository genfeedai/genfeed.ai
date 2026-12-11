import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import {
  buildImageBriefDirection,
  buildImageBriefRunInput,
  buildImageDirection,
} from '@api/collections/images/services/image-generation-direction.util';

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
