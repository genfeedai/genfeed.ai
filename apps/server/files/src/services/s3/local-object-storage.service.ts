import * as fs from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { ConfigService } from '@files/config/config.service';
import { DEFAULT_DOWNLOAD_MAX_BYTES } from '@files/constants/download.constants';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { S3Service } from '@files/services/s3/s3.service';
import {
  LocalStorageProvider,
  resolveContainedPathWithoutSymlinks,
  resolveLocalStorageBaseDir,
} from '@genfeedai/storage';
import { assertSafeObjectKey } from '@libs/security';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';

type StoredObject = { ETag: string; Key: string; Location: string };

const URL_SUFFIX_PATTERN = /[?#]/;

/**
 * The object store of a self-hosted install: the same operations as
 * `S3Service`, on the disk folder the install uploads to and serves media from.
 * An object's links are its plain public link, so nothing is signed.
 */
export class LocalObjectStorageService extends S3Service {
  private readonly baseDir: string;
  private readonly mediaBaseUrl: string;
  private readonly storage: LocalStorageProvider;

  constructor(configService: ConfigService) {
    super(configService);
    this.baseDir = resolveLocalStorageBaseDir(
      configService.get('GENFEED_STORAGE_PATH') || undefined,
    );
    this.mediaBaseUrl = `${configService.get('GENFEEDAI_CDN_URL')}/`;
    this.storage = new LocalStorageProvider(this.baseDir);
  }

  override async uploadFile(
    key: string,
    filePath: string,
    contentType?: string,
  ): Promise<StoredObject> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    await this.storage.uploadFromFile(
      safeKey,
      filePath,
      FILES_TMP_ROOT,
      contentType,
    );
    return this.describe(safeKey);
  }

  override async uploadBuffer(
    key: string,
    buffer: Buffer,
    contentType?: string,
  ): Promise<StoredObject> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    await this.storage.upload(buffer, safeKey, contentType);
    return this.describe(safeKey);
  }

  override async downloadFile(key: string, localPath: string): Promise<void> {
    await this.storage.download(
      assertSafeObjectKey(key, createBadRequest),
      localPath,
      FILES_TMP_ROOT,
    );
  }

  /**
   * A link to this install's own media is read from disk: its host may be
   * private, which the public-network policy for every other link refuses.
   */
  override async downloadFromUrl(
    url: string,
    localPath: string,
    maxBytes?: number,
  ): Promise<void> {
    const key = this.readOwnMediaKey(url);
    if (key === undefined) {
      return super.downloadFromUrl(url, localPath, maxBytes);
    }
    const { size } = await fs.stat(await this.resolveObjectPath(key));
    if (size > (maxBytes ?? DEFAULT_DOWNLOAD_MAX_BYTES)) {
      throw new Error('Media download exceeds size limit');
    }
    await this.downloadFile(key, localPath);
  }

  override async deleteFile(key: string): Promise<void> {
    await this.storage.delete(assertSafeObjectKey(key, createBadRequest));
  }

  override async copyFile(
    sourceKey: string,
    destinationKey: string,
  ): Promise<void> {
    await this.storage.uploadFromFile(
      assertSafeObjectKey(destinationKey, createBadRequest),
      path.join(this.baseDir, assertSafeObjectKey(sourceKey, createBadRequest)),
      this.baseDir,
    );
  }

  override async getFileStream(key: string): Promise<Readable> {
    // Opened first, so a missing file fails here and not in the open response.
    const file = await fs.open(await this.resolveObjectPath(key), 'r');
    return file.createReadStream();
  }

  override async getPresignedDownloadUrlForStoredKey(
    key: string,
  ): Promise<string> {
    return this.getPublicUrl(key);
  }

  override async getPresignedDownloadUrl(key: string): Promise<string> {
    return this.getPublicUrl(key);
  }

  private describe(key: string): StoredObject {
    return { ETag: '', Key: key, Location: this.getPublicUrl(key) };
  }

  private resolveObjectPath(key: string): Promise<string> {
    return resolveContainedPathWithoutSymlinks(
      this.baseDir,
      assertSafeObjectKey(key, createBadRequest),
      createBadRequest,
    );
  }

  /** The object key in a link to this install's media, without its query. */
  private readOwnMediaKey(url: string): string | undefined {
    if (!url.startsWith(this.mediaBaseUrl)) return undefined;
    const [pathname] = url
      .slice(this.mediaBaseUrl.length)
      .split(URL_SUFFIX_PATTERN);
    return decodeURIComponent(pathname ?? '');
  }
}
