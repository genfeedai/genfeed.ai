import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GiftManifest, parseGiftManifest } from './gift-manifest';

// Next config and the server use the same validated, optional build input.
export function readGiftContent(directory: string): GiftManifest {
  const file = join(directory, 'content', 'gifts.json');
  return existsSync(file)
    ? parseGiftManifest(readFileSync(file, 'utf8'))
    : { version: 1, occasions: [] };
}
