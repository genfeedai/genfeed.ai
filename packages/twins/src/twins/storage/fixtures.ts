import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { MEDIA_PREFIX, type StorageFixture } from './index.js';

const CONTENT_TYPES: Record<string, string> = {
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
};

/** Every file of the media fixtures folder, keyed under `twin-media/`. */
export function readMediaFixtures(directory: string): StorageFixture[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({
      body: readFileSync(path.join(directory, entry.name)),
      contentType:
        CONTENT_TYPES[path.extname(entry.name).toLowerCase()] ??
        'application/octet-stream',
      key: `${MEDIA_PREFIX}/${entry.name}`,
    }));
}
