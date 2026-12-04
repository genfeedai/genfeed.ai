import * as fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { ConfigService } from '@files/config/config.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import { safeFetch } from '@libs/security/destination-guard';

async function fetchPublicMediaResponse(
  url: string,
  config?: Pick<ConfigService, 'get'>,
): Promise<Response> {
  const cdnUrl = config?.get('GENFEEDAI_CDN_URL');
  const filesUrl = config?.get('GENFEEDAI_MICROSERVICES_FILES_URL');
  const filesOrigin = filesUrl ? new URL(filesUrl).origin : undefined;
  const configuredOrigins = [
    cdnUrl ? new URL(cdnUrl).origin : undefined,
    isSelfHostedDeployment() ? filesOrigin : undefined,
  ];
  const resolvedUrl =
    url.startsWith('/local/') && (filesUrl || cdnUrl)
      ? new URL(url, filesUrl || cdnUrl).href
      : url;
  const origin = new URL(resolvedUrl).origin;
  if (!isSelfHostedDeployment() && origin === filesOrigin)
    throw new Error(
      'Cloud media cannot download from the files service origin',
    );
  const isConfiguredStorage = configuredOrigins.includes(origin);
  const response = await safeFetch(
    resolvedUrl,
    {
      signal: AbortSignal.timeout(120_000),
    },
    isConfiguredStorage
      ? { allowedOrigins: [origin], allowPrivateNetwork: true }
      : {},
  );
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('Media download failed');
  }
  return response;
}

export async function downloadPublicMedia(
  url: string,
  limitBytes: number,
  config?: Pick<ConfigService, 'get'>,
): Promise<Buffer> {
  const response = await fetchPublicMediaResponse(url, config);
  const body = response.body;
  if (!body) {
    throw new Error('Media download failed');
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      size += value.byteLength;
      if (size > limitBytes)
        throw new Error('Media download exceeds size limit');
      chunks.push(Buffer.from(value));
    }
  } finally {
    try {
      if (!complete) void reader.cancel().catch(() => undefined);
    } finally {
      reader.releaseLock();
    }
  }
  return Buffer.concat(chunks);
}

/**
 * Streams a public or configured-storage media URL directly to a local file,
 * enforcing `limitBytes` without buffering the payload in memory.
 */
export async function downloadPublicMediaToFile(
  url: string,
  destPath: string,
  limitBytes: number,
  config?: Pick<ConfigService, 'get'>,
): Promise<void> {
  const response = await fetchPublicMediaResponse(url, config);
  const body = response.body;
  if (!body) {
    throw new Error('Media download failed');
  }
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > limitBytes) {
    void body.cancel().catch(() => undefined);
    throw new Error('Media download exceeds size limit');
  }

  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  const sourceStream = Readable.fromWeb(
    body as NodeWebReadableStream<Uint8Array>,
  );
  let size = 0;
  const byteCap = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.byteLength;
      callback(
        size > limitBytes
          ? new Error('Media download exceeds size limit')
          : null,
        chunk,
      );
    },
  });

  try {
    await pipeline(sourceStream, byteCap, fs.createWriteStream(destPath));
  } catch (error: unknown) {
    await fs.promises.unlink(destPath).catch(() => undefined);
    throw error;
  }
}
