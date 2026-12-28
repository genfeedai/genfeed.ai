import { FilesMetadataController } from '@files/controllers/files-metadata.controller';
import type { TempFileCleanupCron } from '@files/cron/temp-file-cleanup.cron';
import { UnreadableMediaException } from '@files/helpers/exceptions/unreadable-media.exception';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const deployment = vi.hoisted(() => ({ selfHosted: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isSelfHostedDeployment: () => deployment.selfHosted,
  isCloudDeployment: () => !deployment.selfHosted,
}));

// The network and the disk: the guard records each request with the policy
// it was given; the disk keeps every written file.
const world = vi.hoisted(() => ({
  disk: new Map<string, Buffer>(),
  requests: [] as Array<{ policy: unknown; url: string }>,
  respond: (() => new Response('audio')) as () => Response,
}));
vi.mock('@libs/security/destination-guard', () => ({
  safeFetch: async (url: string, _init: unknown, policy: unknown) => {
    world.requests.push({ policy, url });
    return world.respond();
  },
}));
vi.mock('node:fs', () => ({
  existsSync: () => true,
  mkdirSync: () => undefined,
  promises: {
    open: async (file: string) => {
      world.disk.set(file, Buffer.alloc(0));
      return {
        close: async () => undefined,
        writeFile: async (chunk: Uint8Array) => {
          const written = world.disk.get(file) ?? Buffer.alloc(0);
          world.disk.set(file, Buffer.concat([written, chunk]));
        },
      };
    },
  },
  unlinkSync: (file: string) => {
    world.disk.delete(file);
  },
}));

describe('FilesMetadataController URL download', () => {
  let measured: Array<Buffer | undefined>;
  let probed: string[];
  let readMetadata: () => { duration: number };

  const config = {
    get: (key: string) => {
      if (key === 'GENFEEDAI_CDN_URL') return 'http://minio:9000/bucket';
      if (key === 'GENFEEDAI_MICROSERVICES_FILES_URL')
        return 'http://files:3012';
      return undefined;
    },
  };
  const controller = new FilesMetadataController(
    {
      getVideoMetadata: async (filePath: string) => {
        probed.push(filePath);
        measured.push(world.disk.get(filePath));
        return readMetadata();
      },
    } as unknown as FFmpegService,
    asConfigService(config),
    createMockLogger(),
    { cleanupTempFiles: () => {} } as unknown as TempFileCleanupCron,
  );

  beforeEach(() => {
    deployment.selfHosted = true;
    world.disk.clear();
    world.requests.length = 0;
    world.respond = () => new Response('audio');
    measured = [];
    probed = [];
    readMetadata = () => ({ duration: 5 });
  });

  it('downloads external narration through the public destination guard and keeps no copy once it is measured', async () => {
    world.respond = () =>
      new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });

    const result = await controller.getFileMetadata({
      url: 'https://audio.example/narration.mp3',
    });

    expect(world.requests).toEqual([
      { policy: {}, url: 'https://audio.example/narration.mp3' },
    ]);
    expect(result).toEqual({ duration: 5 });
    expect(probed).toEqual([expect.stringMatching(/\.mp3$/)]);
    expect(measured).toEqual([Buffer.from('audio')]);
    expect(world.disk.size).toBe(0);
  });

  it('permits only the exact configured storage origin on a private network', async () => {
    await controller.getFileMetadata({
      url: 'http://minio:9000/bucket/audio.wav',
    });

    expect(world.requests).toEqual([
      {
        policy: {
          allowPrivateNetwork: true,
          allowedOrigins: ['http://minio:9000'],
        },
        url: 'http://minio:9000/bucket/audio.wav',
      },
    ]);
  });

  it('never probes or writes media when a private address or redirect is rejected', async () => {
    world.respond = () => {
      throw new Error('Destination address is blocked');
    };

    await expect(
      controller.getFileMetadata({ url: 'https://audio.example/redirect' }),
    ).rejects.toBeInstanceOf(HttpException);
    expect(world.disk.size).toBe(0);
    expect(probed).toEqual([]);
  });

  it('rejects oversized responses before buffering or probing', async () => {
    world.respond = () =>
      new Response('audio', {
        headers: { 'content-length': String(301 * 1024 * 1024) },
      });

    await expect(
      controller.getFileMetadata({ url: 'https://audio.example/large' }),
    ).rejects.toMatchObject({ status: 413 });
    expect(world.disk.size).toBe(0);
    expect(probed).toEqual([]);
  });

  it('stops and removes a download that outgrows the limit it did not declare', async () => {
    const chunk = new Uint8Array(1);
    Object.defineProperty(chunk, 'byteLength', { value: 301 * 1024 * 1024 });
    world.respond = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(1));
            controller.enqueue(chunk);
            controller.close();
          },
        }),
      );

    await expect(
      controller.getFileMetadata({ url: 'https://audio.example/undeclared' }),
    ).rejects.toMatchObject({ status: 413 });
    expect(world.disk.size).toBe(0);
    expect(probed).toEqual([]);
  });

  it('tells an unreadable file apart from a failure of this service', async () => {
    const request = { url: 'https://audio.example/clip.mp4' };

    readMetadata = () => {
      throw new UnreadableMediaException('moov atom not found');
    };
    await expect(controller.getFileMetadata(request)).rejects.toMatchObject({
      status: 422,
    });

    readMetadata = () => {
      throw new Error('spawn ffprobe EAGAIN');
    };
    await expect(controller.getFileMetadata(request)).rejects.toMatchObject({
      status: 500,
    });
    expect(world.disk.size).toBe(0);
  });

  it('refuses the Cloud files origin even for an authenticated caller', async () => {
    deployment.selfHosted = false;

    await expect(
      controller.getFileMetadata({
        url: 'http://files:3012/v1/files/download/audios/other-tenant.wav',
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(world.requests).toEqual([]);
    expect(probed).toEqual([]);
  });

  it('accepts authenticated Cloud public narration with the public destination guard', async () => {
    deployment.selfHosted = false;

    await controller.getFileMetadata({
      url: 'https://audio.example/narration.mp3',
    });

    expect(world.requests).toEqual([
      { policy: {}, url: 'https://audio.example/narration.mp3' },
    ]);
  });
});
