import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { defineTwin, type Twin } from './twin.js';

const LEADING_SLASHES = /^\/+/u;

export const MEDIA_HOST = 'media.example.com';

const CONTENT_TYPES: Record<string, string> = {
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
};

/**
 * Serves committed fixture files, so a twin can hand back a media URL the app
 * downloads through the same proxy.
 */
export function createMediaTwin(directory: string): Twin {
  const root = path.resolve(directory);
  return defineTwin({
    hosts: [MEDIA_HOST],
    name: 'media',
    routes({ app }) {
      app.get('/*', async (c) => {
        const relative = decodeURIComponent(c.req.path).replace(
          LEADING_SLASHES,
          '',
        );
        const target = path.resolve(root, relative);
        if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
          return c.json({ error: 'outside_fixtures' }, 400);
        }
        try {
          // Containment on the real path, so a symlink in the fixtures
          // directory cannot lead outside it.
          const realRoot = await realpath(root);
          const realTarget = await realpath(target);
          if (!realTarget.startsWith(`${realRoot}${path.sep}`)) {
            return c.json({ error: 'outside_fixtures' }, 400);
          }
          const body = await readFile(realTarget);
          return c.file(
            body,
            CONTENT_TYPES[path.extname(target).toLowerCase()] ??
              'application/octet-stream',
          );
        } catch {
          return c.json({ error: 'fixture_not_found', path: relative }, 404);
        }
      });
    },
    state: () => ({}),
  });
}
