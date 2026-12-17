import { VisualProjectAuthoringService } from '@api/collections/visual-projects/services/visual-project-authoring.service';
import { fakeProcessImage } from '@api/services/files-microservice/client/image-process.fixture';
import {
  VISUAL_CODE_INSPECTION_TEXT_BYTES,
  VISUAL_CODE_LIMITS,
} from '@genfeedai/contracts/constants';
import type {
  IVisualMotionReport,
  IVisualSandboxMedia,
} from '@genfeedai/contracts/interfaces';
import type { VisualRevision } from '@genfeedai/prisma';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

const revision = {
  id: 'revision',
  projectId: 'project',
  organizationId: 'org',
  brandId: 'brand',
  userId: 'user',
  modelKey: 'model',
  prompt: 'A launch film',
  sourceHash: 'source-hash',
  settings: { width: 640, height: 360, fps: 30, durationFrames: 300 },
  outputRequests: [{ format: 'mp4' }],
  sourceAssetIds: [],
} as unknown as VisualRevision;

const moving: IVisualMotionReport = { stillSpans: [], cuts: [] };
const frozen: IVisualMotionReport = {
  stillSpans: [{ startFrame: 20, endFrame: 299 }],
  cuts: [],
};
const FROZEN_ISSUE =
  'Nothing moves from 0.7s to the end at 10.0s. The final hold may last 4.0s here: keep the piece moving for longer.';

async function solid(color: string, size = 64): Promise<string> {
  const bytes = await sharp({
    create: { width: size, height: size, channels: 3, background: color },
  })
    .png()
    .toBuffer();
  return bytes.toString('base64');
}
async function preview(
  color: string,
  { frames = [0, 150, 299], motion = moving } = {},
) {
  const bytes = await solid(color);
  const media: IVisualSandboxMedia[] = frames.map((frame) => ({
    format: 'png',
    width: 64,
    height: 64,
    frame,
    bytes,
  }));
  return { media, motion };
}

const logo = {
  assetId: 'brand-logo',
  mime: 'image/png',
  bytes: await solid('#445566', 32),
};
const brief = {
  paletteRoles: [{ role: 'Primary', color: '#112233', isRequired: true }],
  requiredLogo: logo,
};
function fixture(brand: unknown, authoredPrompt: string | null = null) {
  const findFirst = vi
    .fn()
    .mockResolvedValue(authoredPrompt ? { prompt: authoredPrompt } : null);
  const service = new VisualProjectAuthoringService(
    {} as never,
    { visualRevision: { findFirst } } as never,
    {} as never,
    { inspectionBrief: vi.fn().mockResolvedValue(brand) } as never,
    { processImage: fakeProcessImage } as never,
  );
  return { findFirst, service };
}
const serviceWith = (brand: unknown) => fixture(brand).service;
const response = (verdict: object) =>
  ({
    choices: [{ message: { content: JSON.stringify(verdict) } }],
  }) as never;
const accepted = { isAccepted: true, issues: [] };

interface InspectionPart {
  type: string;
  text?: string;
  image_url?: { url: string };
}
async function request(
  service: VisualProjectAuthoringService,
  inspection: Awaited<ReturnType<VisualProjectAuthoringService['inspection']>>,
  target = revision,
) {
  const params = await service.inspectionParameters(target, inspection);
  const content = params.messages[0].content as InspectionPart[];
  return {
    text: content[0].text ?? '',
    images: content.flatMap((part) =>
      part.image_url ? [part.image_url.url] : [],
    ),
  };
}

describe('brand frame inspection', () => {
  it('sends the required logo as the last image and asks whether it appears', async () => {
    const service = serviceWith(brief);
    const { images, text } = await request(
      service,
      await service.inspection(revision, await preview('#112233')),
    );
    expect(images).toHaveLength(4);
    const { data } = await sharp(
      Buffer.from(images.at(-1)?.split(',')[1] ?? '', 'base64'),
    )
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)]).toEqual([0x44, 0x55, 0x66]);
    expect(text).toContain('isLogoVisible');
  });

  it('asks nothing about a logo for an unbranded render', async () => {
    const service = serviceWith(null);
    const inspection = await service.inspection(
      revision,
      await preview('#2EC4B6'),
    );
    const { images, text } = await request(service, inspection);
    expect(images).toHaveLength(3);
    expect(text).not.toContain('isLogoVisible');
    expect(service.parseInspection(response(accepted), inspection)).toEqual({
      isAccepted: true,
      issues: [],
      brandChecks: { palette: 'not_checked', logo: 'not_checked' },
    });
  });

  it('rejects frames with a dominant colour outside the palette, naming it', async () => {
    const service = serviceWith(brief);
    const result = service.parseInspection(
      response({ ...accepted, isLogoVisible: true }),
      await service.inspection(revision, await preview('#2EC4B6')),
    );
    expect(result.isAccepted).toBe(false);
    expect(result.issues[0]).toContain('#2EC4B6');
    expect(result.brandChecks).toEqual({ palette: 'failed', logo: 'passed' });
  });

  it('rejects frames that omit a required, staged logo', async () => {
    const service = serviceWith(brief);
    const result = service.parseInspection(
      response({
        isAccepted: true,
        issues: ['Text is cropped'],
        isLogoVisible: false,
      }),
      await service.inspection(revision, await preview('#112233')),
    );
    expect(result).toEqual({
      isAccepted: false,
      issues: [
        'The required brand logo does not appear in any inspected frame.',
        'Text is cropped',
      ],
      brandChecks: { palette: 'passed', logo: 'failed' },
    });
  });

  it('accepts on-brand frames and records both checks as passed', async () => {
    const service = serviceWith(brief);
    expect(
      service.parseInspection(
        response({ ...accepted, isLogoVisible: true }),
        await service.inspection(revision, await preview('#112233')),
      ),
    ).toEqual({
      isAccepted: true,
      issues: [],
      brandChecks: { palette: 'passed', logo: 'passed' },
    });
  });

  it('does not reject on a logo answer it cannot read, and records it as not checked', async () => {
    const service = serviceWith(brief);
    const result = service.parseInspection(
      response({ ...accepted, isLogoVisible: null }),
      await service.inspection(revision, await preview('#112233')),
    );
    expect(result.isAccepted).toBe(true);
    expect(result.brandChecks.logo).toBe('not_checked');
  });

  it('does not call a logo missing when its own file cannot be opened', async () => {
    const service = serviceWith({
      ...brief,
      requiredLogo: { ...logo, bytes: Buffer.from('logo').toString('base64') },
    });
    const inspection = await service.inspection(
      revision,
      await preview('#112233'),
    );
    expect((await request(service, inspection)).images).toHaveLength(3);
    const result = service.parseInspection(
      response({ ...accepted, isLogoVisible: false }),
      inspection,
    );
    expect(result.isAccepted).toBe(true);
    expect(result.brandChecks.logo).toBe('not_checked');
  });

  it('keeps the model verdict when it already rejects the render', async () => {
    const service = serviceWith(null);
    expect(
      service.parseInspection(
        response({ isAccepted: false, issues: ['Overlapping text'] }),
        await service.inspection(revision, await preview('#112233')),
      ).isAccepted,
    ).toBe(false);
  });
});

describe('movement inspection', () => {
  it('gives the model every frame with its time and which side of a cut it is on', async () => {
    const service = serviceWith(brief);
    const { images, text } = await request(
      service,
      await service.inspection(
        revision,
        await preview('#112233', {
          frames: [0, 60, 149, 150, 200, 230, 260, 299],
          motion: { stillSpans: [], cuts: [150] },
        }),
      ),
    );
    expect(images).toHaveLength(VISUAL_CODE_LIMITS.previewFrames + 1);
    expect(text).toContain('The piece lasts 10.00s.');
    expect(text).toContain(
      [
        '1. 0.00s',
        '2. 2.00s',
        '3. 4.97s, last frame before a cut',
        '4. 5.00s, first frame after a cut',
        '5. 6.67s',
        '6. 7.67s',
        '7. 8.67s',
        '8. 9.97s',
      ].join('\n'),
    );
  });

  it('rejects a frozen piece the model liked, with a range the repair can act on', async () => {
    const service = serviceWith(null);
    const inspection = await service.inspection(
      revision,
      await preview('#112233', { motion: frozen }),
    );
    const { text } = await request(service, inspection);
    expect(text).toContain(FROZEN_ISSUE);
    expect(text).toContain('A launch film');
    expect(
      service.parseInspection(
        response({ ...accepted, isStillnessRequested: false }),
        inspection,
      ),
    ).toMatchObject({ isAccepted: false, issues: [FROZEN_ISSUE] });
  });

  it('rejects a frozen piece when the model does not answer the stillness question', async () => {
    const service = serviceWith(null);
    expect(
      service.parseInspection(
        response(accepted),
        await service.inspection(
          revision,
          await preview('#112233', { motion: frozen }),
        ),
      ).isAccepted,
    ).toBe(false);
  });

  it('accepts a deliberate end hold', async () => {
    const service = serviceWith(null);
    const inspection = await service.inspection(
      revision,
      await preview('#112233', {
        motion: { stillSpans: [{ startFrame: 208, endFrame: 299 }], cuts: [] },
      }),
    );
    expect(
      service.parseInspection(response(accepted), inspection),
    ).toMatchObject({ isAccepted: true, issues: [] });
    expect((await request(service, inspection)).text).not.toContain(
      'isStillnessRequested',
    );
  });

  it('lets a brief that asks for stillness win', async () => {
    const service = serviceWith(null);
    const still = { ...revision, prompt: 'A motionless title card' };
    const inspection = await service.inspection(
      still,
      await preview('#112233', { motion: frozen }),
    );
    expect(
      service.parseInspection(
        response({ ...accepted, isStillnessRequested: true }),
        inspection,
      ),
    ).toMatchObject({ isAccepted: true, issues: [] });
  });

  it('judges an export without a prompt by the brief its source was written for', async () => {
    const { findFirst, service } = fixture(null, 'A motionless title card');
    const inspection = await service.inspection(
      { ...revision, prompt: null },
      await preview('#112233', { motion: frozen }),
    );
    expect(findFirst.mock.calls[0][0].where).toEqual({
      projectId: 'project',
      organizationId: 'org',
      brandId: 'brand',
      isDeleted: false,
      sourceHash: 'source-hash',
      prompt: { not: null },
    });
    expect((await request(service, inspection)).text).toContain(
      'A motionless title card',
    );
  });

  it('reports but does not block stillness in source a person supplied', async () => {
    const service = serviceWith(null);
    const inspection = await service.inspection(
      { ...revision, prompt: null },
      await preview('#112233', { motion: frozen }),
    );
    expect((await request(service, inspection)).text).not.toContain(
      'isStillnessRequested',
    );
    expect(
      service.parseInspection(
        response({ ...accepted, isStillnessRequested: true }),
        inspection,
      ),
    ).toMatchObject({ isAccepted: true, issues: [FROZEN_ISSUE] });
  });

  it('does not judge movement when only stills were asked for', async () => {
    const service = serviceWith(null);
    expect(
      service.parseInspection(
        response(accepted),
        await service.inspection(
          {
            ...revision,
            outputRequests: [{ format: 'png', frame: 0 }],
          } as unknown as VisualRevision,
          await preview('#112233', { motion: frozen }),
        ),
      ),
    ).toMatchObject({ isAccepted: true, issues: [] });
  });

  it('keeps the largest request inside the text the quote reserved', async () => {
    const service = serviceWith(brief);
    const longest = {
      ...revision,
      prompt: 'é'.repeat(VISUAL_CODE_LIMITS.promptBytes / 2),
      settings: { width: 640, height: 360, fps: 30, durationFrames: 900 },
    } as unknown as VisualRevision;
    const { images, text } = await request(
      service,
      await service.inspection(
        longest,
        await preview('#112233', {
          frames: [0, 199, 200, 399, 400, 599, 600, 899],
          motion: {
            stillSpans: [
              { startFrame: 200, endFrame: 399 },
              { startFrame: 400, endFrame: 599 },
              { startFrame: 600, endFrame: 899 },
            ],
            cuts: [200, 400, 600],
          },
        }),
      ),
      longest,
    );
    expect(images).toHaveLength(VISUAL_CODE_LIMITS.previewFrames + 1);
    expect(text.match(/Nothing moves/g)).toHaveLength(3);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(
      VISUAL_CODE_INSPECTION_TEXT_BYTES,
    );
  });

  it.each([
    ['no movement report', { motion: undefined }],
    ['no frames', { media: [] }],
  ])('refuses a preview with %s', async (_label, change) => {
    const service = serviceWith(null);
    await expect(
      service.inspection(revision, {
        ...(await preview('#112233')),
        ...change,
      }),
    ).rejects.toThrow('visual_check_missing_frames');
  });

  it('refuses more frames than the quote covers', async () => {
    const service = serviceWith(null);
    await expect(
      service.inspection(
        revision,
        await preview('#112233', { frames: [0, 1, 2, 3, 4, 5, 6, 7, 8] }),
      ),
    ).rejects.toThrow('visual_check_missing_frames');
  });
});
