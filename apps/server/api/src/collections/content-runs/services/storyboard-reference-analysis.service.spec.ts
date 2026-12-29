import { StoryboardReferenceAnalysisService } from '@api/collections/content-runs/services/storyboard-reference-analysis.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { IMediaPerception } from '@genfeedai/contracts/interfaces';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

interface Part {
  image_url?: { url: string };
  text?: string;
  type: string;
}

const style = {
  label: 'Warm studio',
  palette: ['cream'],
  lighting: 'soft',
  lens: 'normal',
  grade: 'grain',
  typography: '',
};

const videoAnalysis = {
  title: 'Reel',
  logline: '',
  style,
  shots: [],
};

const request = {
  assetId: 'video-1',
  brandId: 'brand-1',
  organizationId: 'org-1',
  planBudgetSeconds: null,
  supportedDurationsSeconds: [4, 6, 8],
};

function perception(overrides: Partial<IMediaPerception> = {}) {
  return {
    framesStatus: 'ready',
    frames: [
      { index: 0, timestampSeconds: 1, url: 'https://cdn/f0.jpg' },
      { index: 1, timestampSeconds: 5, url: 'https://cdn/f1.jpg' },
    ],
    ocrStatus: 'ready',
    ocr: [
      { frameIndex: 1, text: 'Day 1' },
      { frameIndex: 0, text: '' },
    ],
    transcriptStatus: 'ready',
    transcript: { text: 'Breathe in and slide.', language: 'en' },
    description: { summary: 'A woman on a reformer.' },
    ...overrides,
  } as unknown as IMediaPerception;
}

function setup(
  options: {
    asset?: Record<string, unknown> | null;
    brand?: Record<string, unknown> | null;
    detectLog?: string | Error;
    duration?: number;
    stored?: IMediaPerception | null;
    answer?: unknown;
  } = {},
) {
  const asset =
    options.asset === undefined
      ? {
          category: 'VIDEO',
          cdnUrl: 'https://cdn/reference.mp4',
          sourceActionId: null,
        }
      : options.asset;
  const calls: Array<{ messages: Array<{ content: string | Part[] }> }> = [];
  const thumbnails: number[] = [];
  const llm = {
    completeStructured: vi.fn(async (params: (typeof calls)[number]) => {
      calls.push(params);
      return options.answer ?? videoAnalysis;
    }),
  };
  const service = new StoryboardReferenceAnalysisService(
    {
      brand: {
        findFirst: vi.fn(async () =>
          options.brand === undefined
            ? {
                label: 'Lumen Pilates',
                description: 'Reformer classes in Lisbon, first class free.',
                text: 'Warm, direct, no hype.',
              }
            : options.brand,
        ),
      },
      ingredient: { findFirst: vi.fn(async () => asset) },
    } as never,
    { buildUrl: (key: string) => `https://cdn/${key}` } as never,
    {
      probeMediaFromUrl: vi.fn(async () => ({
        durationSeconds: options.duration ?? 14.2,
        sizeBytes: 1_000_000,
      })),
      inspectVideoQa: vi.fn(async () => {
        if (options.detectLog instanceof Error) throw options.detectLog;
        return { detectLog: options.detectLog ?? '' };
      }),
      generateThumbnail: vi.fn(
        async (_url: string, id: string, seconds: number) => {
          thumbnails.push(seconds);
          return { ingredientId: id, thumbnailUrl: `https://cdn/${id}.jpg` };
        },
      ),
    } as never,
    {
      getForAsset: vi.fn(async () =>
        options.stored === undefined ? null : options.stored,
      ),
    } as never,
    llm as never,
    { error: vi.fn(), warn: vi.fn() } as never,
  );
  const user = () => calls[0].messages[1].content as Part[];
  const system = () => calls[0].messages[0].content as string;
  return { service, user, system, thumbnails, llm };
}

describe('StoryboardReferenceAnalysisService', () => {
  it('keeps the stored text and transcript but looks at more than the stored frames', async () => {
    const { service, user, thumbnails } = setup({ stored: perception() });
    const result = await service.analyse(request);
    expect(result).toEqual({
      kind: 'video',
      provenance: null,
      runtimeBudgetSeconds: 30,
      analysis: videoAnalysis,
    });
    expect(thumbnails).toHaveLength(29);
    const [context, ...frames] = user();
    expect(JSON.parse(context.text ?? '')).toEqual({
      durationSeconds: 14.2,
      kind: 'video',
      measuredCutSeconds: [],
      onScreenText: [{ atSeconds: 5, text: 'Day 1' }],
      summary: 'A woman on a reformer.',
      transcript: 'Breathe in and slide.',
    });
    expect(
      frames.some((part) => part.image_url?.url === 'https://cdn/f0.jpg'),
    ).toBe(false);
  });

  it('shows a frame of every take of a fast reel, in order', async () => {
    // Take starts of a real 23 s reel; the shortest take runs 0.7 s.
    const takes = [
      0, 1.54, 2.4, 3.54, 4.58, 5.3, 7.5, 10.71, 13, 15.83, 16.83, 18.2, 21, 23,
    ];
    const { service, user } = setup({ stored: perception(), duration: 23 });
    await service.analyse(request);
    const times = user().flatMap((part) => {
      const match = part.text?.match(/^Frame sampled at ([\d.]+) seconds/);
      return match ? [Number(match[1])] : [];
    });
    expect(times).toEqual([...times].sort((a, b) => a - b));
    for (const [index, start] of takes.slice(0, -1).entries())
      expect(
        times.some((time) => time >= start && time < takes[index + 1]),
        `take at ${start} s`,
      ).toBe(true);
  });

  it.each([
    [2, 8],
    [60, 48],
  ])('reads a %s s video in %s frames', async (duration, count) => {
    const { service, thumbnails } = setup({ duration });
    await service.analyse(request);
    expect(thumbnails).toHaveLength(count);
    expect(Math.max(...thumbnails)).toBeLessThan(duration);
  });

  it('gives the model the cuts measured on every frame', async () => {
    const { service, user } = setup({
      detectLog:
        'n: 0 pts: 37 pts_time:1.541667\nn: 1 pts: 85 pts_time:3.541667',
    });
    await service.analyse(request);
    expect(JSON.parse(user()[0].text ?? '').measuredCutSeconds).toEqual([
      1.541667, 3.541667,
    ]);
  });

  it('still analyses the frames when the cuts cannot be measured', async () => {
    const { service, user } = setup({ detectLog: new Error('ffmpeg') });
    await expect(service.analyse(request)).resolves.toMatchObject({
      kind: 'video',
    });
    expect(JSON.parse(user()[0].text ?? '').measuredCutSeconds).toEqual([]);
  });

  it('tells the model how many shots fit the runtime', async () => {
    const { service, system } = setup({ stored: null });
    await service.analyse({ ...request, planBudgetSeconds: 20 });
    expect(system()).toContain('Return 2-5 shots in playback order');
    expect(system()).toContain('at most 20 seconds');
  });

  it('asks for every take of a reel with more takes than shots, at the measured cut times', async () => {
    const { service, system } = setup({ stored: null });
    await service.analyse({ ...request, planBudgetSeconds: 20 });
    const prompt = system();
    expect(prompt).toContain('When the reference has more takes than 5');
    expect(prompt).toContain('never drop a take');
    expect(prompt).toMatch(/measuredCutSeconds are hard cuts .* exact times/);
    expect(prompt).toMatch(/camera move such as [^;]*\broll\b/);
  });

  it('lets a longer reference set the runtime', async () => {
    const { service, system } = setup({ stored: null, duration: 44.1 });
    const result = await service.analyse({ ...request, planBudgetSeconds: 20 });
    expect(result).toMatchObject({ runtimeBudgetSeconds: 45 });
    expect(system()).toContain('Return 2-11 shots in playback order');
  });

  it('reads a still image as its own frame', async () => {
    const answer = {
      title: 'Portrait',
      style,
      composition: 'Left third.',
      referenceRoles: [],
      overlays: [],
      prompt: 'A portrait.',
    };
    const { service, user, system } = setup({
      asset: { category: 'IMAGE', cdnUrl: 'https://cdn/ref.jpg' },
      answer,
    });
    const result = await service.analyse({ ...request, assetId: 'image-1' });
    expect(result).toEqual({
      kind: 'image',
      provenance: null,
      analysis: answer,
    });
    expect(
      user()
        .filter((part) => part.type === 'image_url')
        .map((part) => part.image_url?.url),
    ).toEqual(['https://cdn/ref.jpg']);
    expect(system()).toContain('one prompt for an original recreation');
    expect(system()).toContain('Lumen Pilates');
  });

  it('rewrites the reference for the brand: its product, prices and words stay out', async () => {
    const { service, system } = setup({ stored: null });
    await service.analyse(request);
    const prompt = system();
    expect(prompt).toContain('The recreation sells the brand below');
    expect(prompt).toContain(
      "never the reference's words, prices, discounts, product names, brand names or people",
    );
    expect(prompt).toContain(
      '"name":"Lumen Pilates","about":"Reformer classes in Lisbon, first class free.\\nWarm, direct, no hype."',
    );
  });

  it('keeps where an imported reference came from', async () => {
    const { service } = setup({
      stored: null,
      asset: {
        category: 'VIDEO',
        cdnUrl: 'https://cdn/ad.mp4',
        metadata: { label: 'Meta ad by Acme (123)' },
        origin: 'IMPORTED',
        sourceActionId: 'ads-research:abc',
      },
    });
    const result = await service.analyse(request);
    expect(result.provenance).toBe('Meta ad by Acme (123)');
  });

  it('refuses to analyse without the brand it rewrites for', async () => {
    const { service, llm } = setup({ brand: null });
    await expect(service.analyse(request)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(llm.completeStructured).not.toHaveBeenCalled();
  });

  it('refuses a video longer than a minute', async () => {
    const { service } = setup({ duration: 61 });
    await expect(service.analyse(request)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it.each([
    ['missing', null],
    [
      'an imported remix source',
      {
        category: 'VIDEO',
        cdnUrl: 'https://cdn/x.mp4',
        sourceActionId: 'remix-source:1',
      },
    ],
  ])('refuses %s asset', async (_name, asset) => {
    const { service } = setup({ asset });
    await expect(service.analyse(request)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('answers a retryable error when the model reply cannot be used', async () => {
    const { service, llm } = setup({ stored: null });
    llm.completeStructured.mockRejectedValueOnce(new Error('bad json'));
    await expect(service.analyse(request)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
