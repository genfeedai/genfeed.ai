import { Readable } from 'node:stream';
import { registerStoryActions } from '@api/collections/workflows/utils/story-actions';
import {
  fitScore,
  radioMix,
  storyEncoder,
} from '@api/collections/workflows/utils/story-audio';
import { pictureBook } from '@api/collections/workflows/utils/story-book';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { EDITOR_RENDERER_VERSION } from '@genfeedai/contracts/interfaces';
import { WorkflowEngine } from '@genfeedai/workflows/engine';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

const tone = (seconds: number): Buffer => {
  const rate = 44100;
  const samples = rate * seconds;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    wav.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 440 * index) / rate) * 8000),
      44 + index * 2,
    );
  }
  return wav;
};

describe('reusable story actions', () => {
  it.each([
    // A picture beside its neighbour, or above it, and the paper around them.
    ['upright', false, [54, 96], [140, 460], [600, 460]],
    ['wide', true, [96, 54], [200, 160], [100, 460]],
  ] as const)(
    'embeds every %s scene in a flattened twelve-page book with a valid cross-reference table',
    async (_shape, isWide, [width, height], picture, paper) => {
      const art = await sharp({
        create: { width, height, channels: 3, background: 'red' },
      })
        .jpeg()
        .toBuffer();
      const pages = Array.from({ length: 24 }, (_, i) => ({
        read: async () => art,
        narration: `Noël & <${i}> in the snow.`,
      }));
      const pdf = await pictureBook(
        fakeFilesClient,
        'Noël & Friends',
        pages,
        12,
        isWide,
      );
      const bytes = pdf.toString('latin1');
      expect(bytes.startsWith('%PDF-1.4')).toBe(true);
      expect(bytes.match(/\/Type \/Page /g)).toHaveLength(12);
      const index = Number(bytes.split('startxref\n')[1].split('\n')[0]);
      expect(bytes.slice(index, index + 4)).toBe('xref');
      for (const [i, row] of bytes
        .slice(index)
        .split('\n')
        .slice(3, 41)
        .entries()) {
        const start = Number(row.slice(0, 10));
        expect(bytes.startsWith(`${i + 1} 0 obj`, start)).toBe(true);
      }
      const first = bytes.indexOf('stream\n') + 7;
      const image = pdf.subarray(first, bytes.indexOf('\nendstream', first));
      const colorAt = async (left: number, top: number) => [
        ...(await sharp(image)
          .extract({ left, top, width: 1, height: 1 })
          .raw()
          .toBuffer()),
      ];
      const [red, green] = await colorAt(picture[0], picture[1]);
      expect(red - green).toBeGreaterThan(200);
      // The paper shows around a scene, never a black bar.
      expect(Math.min(...(await colorAt(paper[0], paper[1])))).toBeGreaterThan(
        200,
      );
    },
    30000,
  );
  it('validates encoder availability and mixes real MP3 with a repeating score when installed', async () => {
    if (!(await storyEncoder())) {
      await expect(radioMix(tone(2), tone(1), 5)).rejects.toThrow(
        'Story audio requires FFmpeg',
      );
      return;
    }
    const mp3 = await radioMix(tone(2), tone(1), 5);
    expect(mp3.toString('ascii', 0, 3)).toBe('ID3');
    expect(mp3.byteLength).toBeGreaterThan(75000);
    expect(mp3.subarray(0, 4096).includes('TCOP')).toBe(false);
    const credited = await radioMix(
      tone(2),
      tone(1),
      5,
      'Music: “Jul” by Scott Buckley, CC BY 4.0',
    );
    // The ID3 header leads the file; TCOP is its copyright frame.
    const tags = credited.subarray(0, 4096);
    expect(tags.includes('TCOP')).toBe(true);
    expect(tags.includes('Music: “Jul” by Scott Buckley, CC BY 4.0')).toBe(
      true,
    );
  }, 20000);
  it('loops a short carol to the film length and rejects impossible lengths', async () => {
    await expect(fitScore(tone(1), 2)).rejects.toThrow('Invalid score length');
    if (!(await storyEncoder())) {
      await expect(fitScore(tone(1), 12)).rejects.toThrow(
        'Story audio requires FFmpeg',
      );
      return;
    }
    const mp3 = await fitScore(tone(1), 12);
    expect(mp3.toString('ascii', 0, 3)).toBe('ID3');
    // 12 s at 160 kbit/s is about 240 kB; one unlooped second would be ~20 kB.
    expect(mp3.byteLength).toBeGreaterThan(200000);
  }, 20000);
  it('rejects a tenant poster before reading another brand’s source', async () => {
    const engine = new WorkflowEngine();
    const read = vi.fn(async () => Readable.from([]));
    registerStoryActions(engine, {
      generationKinds: generationKindsWithOff(),
      helper: {
        requireMediaAsset: async () => ({ brandId: 'other' }),
      } as never,
      files: { getFileFromS3: read } as never,
      base: 'https://test.invalid',
      queue: {} as never,
    });
    const result = await engine.execute(
      {
        id: 'workflow',
        versionId: 'v1',
        userId: 'owner',
        organizationId: 'org',
        brandId: 'brand',
        lockedNodeIds: [],
        edges: [],
        nodes: [
          {
            id: 'p',
            label: 'poster',
            type: 'genfeedAction',
            inputs: [],
            config: {
              actionId: 'story.poster-overlay',
              parameters: { title: 'Title', imageUrl: 'asset' },
            },
          },
        ],
      },
      { maxRetries: 0 },
    );
    expect(result.status).toBe('failed');
    expect(read).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 'portrait'],
    ['9:16', 'portrait'],
    ['16:9', 'landscape'],
  ])(
    'joins the shots of a %s film into one %s film and takes no picture',
    async (aspectRatio, format) => {
      const engine = new WorkflowEngine();
      const films: Record<string, string[]> = {};
      registerStoryActions(engine, {
        generationKinds: generationKindsWithOff(),
        helper: {
          requireMediaAsset: async (url: string) => ({
            brandId: 'brand',
            objectKey: `ingredients/videos/${url}`,
          }),
        } as never,
        files: {
          extractMetadataFromUrl: async () => ({ duration: 7.04 }),
          getPresignedDownloadUrlForObjectKey: async (key: string) =>
            `https://signed.test/${key}`,
        } as never,
        base: 'https://test.invalid',
        queue: {
          processVideo: async ({
            id,
            params,
          }: {
            id: string;
            params: {
              assetManifest: { ingredientUrl: string; type: string }[];
              snapshot: { settings: { format: string } };
            };
          }) => {
            films[params.snapshot.settings.format] = params.assetManifest
              .filter(({ type }) => type === 'video')
              .map(
                ({ ingredientUrl }) => ingredientUrl.split('/').at(-1) ?? '',
              );
            return { jobId: id };
          },
          waitForJob: async () => ({
            durationFrames: 720,
            durationSeconds: 30,
            fps: 24,
            height: 1920,
            rendererVersion: EDITOR_RENDERER_VERSION,
            s3Key: 'ingredients/videos/film.mp4',
            size: 1,
            url: 'https://test.invalid/film.mp4',
            width: 1080,
          }),
        } as never,
      });
      const each = <T>(make: (index: number) => T) =>
        Array.from({ length: 2 }, (_, i) => make(i));
      const result = await engine.execute(
        {
          id: 'workflow',
          versionId: 'v1',
          userId: 'owner',
          organizationId: 'org',
          brandId: 'brand',
          lockedNodeIds: [],
          edges: [],
          nodes: [
            {
              id: 'film',
              label: 'film',
              type: 'genfeedAction',
              inputs: [],
              config: {
                actionId: 'story.compose-film',
                parameters: {
                  musicUrl: 'score',
                  names: 'Anna, Tom',
                  narration: each((i) => ({
                    result: { audioUrl: `voice-${i}`, duration: 4 },
                  })),
                  clips: each((i) => ({ result: { videoUrl: `shot-${i}` } })),
                  title: 'Our story',
                  ...(aspectRatio ? { aspectRatio } : {}),
                },
              },
            },
          ],
        },
        { maxRetries: 0 },
      );
      expect(result.error).toBeUndefined();
      expect(films).toEqual({ [format]: each((i) => `shot-${i}`) });
    },
  );
});
