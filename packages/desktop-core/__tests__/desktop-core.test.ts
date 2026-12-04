import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceAssetsDir,
  buildWorkspaceDraftsPath,
  buildWorkspaceThreadsPath,
  isPathInsideRealRoot,
  resolvePathInsideRoot,
} from '../src/index';

describe('workspace path builders', () => {
  const root = path.join(path.sep, 'workspaces', 'acme');

  it('builds the assets dir under .genfeed/assets', () => {
    expect(buildWorkspaceAssetsDir(root)).toBe(
      path.join(root, '.genfeed', 'assets'),
    );
  });

  it('builds the drafts path under .genfeed/content-runs.json', () => {
    expect(buildWorkspaceDraftsPath(root)).toBe(
      path.join(root, '.genfeed', 'content-runs.json'),
    );
  });

  it('builds the threads path under .genfeed/threads.json', () => {
    expect(buildWorkspaceThreadsPath(root)).toBe(
      path.join(root, '.genfeed', 'threads.json'),
    );
  });
});

describe('isPathInsideRealRoot', () => {
  const root = path.join(path.sep, 'workspaces', 'acme');

  it('accepts the root itself and descendants while rejecting sibling prefixes', () => {
    expect(isPathInsideRealRoot(root, root)).toBe(true);
    expect(isPathInsideRealRoot(root, path.join(root, 'clip.mp4'))).toBe(true);
    expect(
      isPathInsideRealRoot(
        root,
        path.join(path.sep, 'workspaces', 'acme-evil'),
      ),
    ).toBe(false);
  });
});

describe('resolvePathInsideRoot', () => {
  const root = path.join(path.sep, 'workspaces', 'acme');

  it('resolves a relative path inside the root', () => {
    expect(resolvePathInsideRoot(root, 'notes/todo.md')).toBe(
      path.join(root, 'notes', 'todo.md'),
    );
  });

  it('returns the root itself for "."', () => {
    expect(resolvePathInsideRoot(root, '.')).toBe(root);
  });

  it('throws when the path escapes the root via ..', () => {
    expect(() => resolvePathInsideRoot(root, '../outside.txt')).toThrow(
      'Path escapes workspace root',
    );
  });

  it('throws for sibling directories sharing the root prefix', () => {
    expect(() => resolvePathInsideRoot(root, '../acme-evil/file.txt')).toThrow(
      'Path escapes workspace root',
    );
  });
});
