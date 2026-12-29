import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { FileProcessor } from '@files/processors/file.processor';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { S3Service } from '@files/services/s3/s3.service';
import { WebSocketService } from '@files/services/websocket/websocket.service';
import type { FileJobData } from '@files/shared/interfaces/job.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test } from '@nestjs/testing';
import type { Job } from 'bullmq';

const TOO_LARGE_BYTES = 3 * 1024 * 1024 * 1024;

describe('FileProcessor download-file limits', () => {
  let server: Server;
  let origin: string;
  let workDir: string;
  let processor: FileProcessor;
  let respond: (response: ServerResponse) => void;

  const job = (): Job<FileJobData> =>
    ({
      data: {
        ingredientId: 'ingredient-1',
        params: { index: 1, type: 'voices', url: `${origin}/voice.mp3` },
      },
      id: 'job-1',
      name: 'download-file',
      updateProgress: vi.fn(),
    }) as unknown as Job<FileJobData>;
  const target = () => path.join(workDir, 'file-1.mp3');

  beforeEach(async () => {
    server = createServer((_request, response) => respond(response));
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    workDir = mkdtempSync(path.join(tmpdir(), 'file-download-'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        FileProcessor,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'GENFEEDAI_CDN_URL' ? origin : undefined,
            ingredientsEndpoint: `${origin}/ingredients`,
            isAuthorizedMediaDeliveryEnabled: false,
          },
        },
        { provide: FFmpegService, useValue: { getTempPath: () => workDir } },
        { provide: HttpService, useValue: new HttpService() },
        { provide: LoggerService, useValue: { error: vi.fn(), log: vi.fn() } },
        { provide: S3Service, useValue: {} },
        { provide: WebSocketService, useValue: { sendProgress: vi.fn() } },
      ],
    }).compile();
    processor = moduleRef.get(FileProcessor);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(workDir, { force: true, recursive: true });
  });

  it('writes the downloaded bytes and reports their size', async () => {
    respond = (response) => response.end('voice-bytes');

    const result = await processor.handleDownloadFile(job());

    expect(result).toMatchObject({ outputPath: target(), size: 11 });
    expect(readFileSync(target(), 'utf8')).toBe('voice-bytes');
  });

  it('refuses a source above the size limit and leaves no file', async () => {
    respond = (response) => {
      response.writeHead(200, { 'content-length': String(TOO_LARGE_BYTES) });
      response.write('first-chunk');
    };

    await expect(processor.handleDownloadFile(job())).rejects.toThrow(
      /size limit/,
    );
    expect(existsSync(target())).toBe(false);
  });

  it('gives up on a source that never finishes and leaves no file', async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(300));
    respond = (response) => {
      response.writeHead(200);
      response.write('first-chunk');
    };

    await expect(processor.handleDownloadFile(job())).rejects.toThrow();
    expect(existsSync(target())).toBe(false);
  });
});
