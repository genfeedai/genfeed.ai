import fs from 'node:fs';
import path from 'node:path';

const METADATA_DIR = '.genfeed';

export function buildWorkspaceAssetsDir(root: string): string {
  return path.join(root, METADATA_DIR, 'assets');
}

export function buildWorkspaceDraftsPath(root: string): string {
  return path.join(root, METADATA_DIR, 'content-runs.json');
}

export function buildWorkspaceThreadsPath(root: string): string {
  return path.join(root, METADATA_DIR, 'threads.json');
}

export function isPathInsideRealRoot(
  realRoot: string,
  candidateRealPath: string,
): boolean {
  return (
    candidateRealPath === realRoot ||
    candidateRealPath.startsWith(realRoot + path.sep)
  );
}

export function resolvePathInsideRoot(root: string, rel: string): string {
  const resolved = path.resolve(root, rel);

  if (!isPathInsideRealRoot(root, resolved)) {
    throw new Error('Path escapes workspace root');
  }

  return resolved;
}

/**
 * `resolvePathInsideRoot` compares text only, so a symlink inside the folder
 * that points elsewhere passes it. This also follows links: the deepest part
 * of the path that exists must resolve to somewhere inside the folder's real
 * location, and a link that cannot be resolved is refused.
 */
export function resolveRealPathInsideRoot(
  root: string,
  rel: string,
  preResolvedRealRoot?: string,
): string {
  const realRoot = preResolvedRealRoot ?? fs.realpathSync(root);
  const resolved = resolvePathInsideRoot(realRoot, rel);

  let probe = resolved;
  for (;;) {
    try {
      fs.lstatSync(probe);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('Path escapes workspace root');
      }
      const parent = path.dirname(probe);
      if (parent === probe) {
        throw new Error('Path escapes workspace root');
      }
      probe = parent;
    }
  }

  let realProbe: string;
  try {
    realProbe = fs.realpathSync(probe);
  } catch {
    throw new Error('Path escapes workspace root');
  }

  if (!isPathInsideRealRoot(realRoot, realProbe)) {
    throw new Error('Path escapes workspace root');
  }

  return resolved;
}

/** Async equivalent of `resolveRealPathInsideRoot` for non-blocking directory traversal. */
export async function resolveRealPathInsideRootAsync(
  root: string,
  rel: string,
  preResolvedRealRoot?: string,
): Promise<string> {
  const realRoot = preResolvedRealRoot ?? (await fs.promises.realpath(root));
  const resolved = resolvePathInsideRoot(realRoot, rel);

  let probe = resolved;
  for (;;) {
    try {
      await fs.promises.lstat(probe);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('Path escapes workspace root');
      }
      const parent = path.dirname(probe);
      if (parent === probe) {
        throw new Error('Path escapes workspace root');
      }
      probe = parent;
    }
  }

  let realProbe: string;
  try {
    realProbe = await fs.promises.realpath(probe);
  } catch {
    throw new Error('Path escapes workspace root');
  }

  if (!isPathInsideRealRoot(realRoot, realProbe)) {
    throw new Error('Path escapes workspace root');
  }

  return resolved;
}
