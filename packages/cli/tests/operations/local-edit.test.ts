import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { VISUAL_CODE_RENDERER_VERSION as version } from '@genfeedai/contracts/constants/visual-code.constant';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runLocalEdit } from '@/operations/local-edit';

const recipe = {
  operation: 'motion',
  settings: { durationFrames: 30, fps: 30, height: 360, width: 640 },
} as const;
describe('workspace edits', () => {
  let dir: string;
  let input: string;
  let output: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(process.cwd(), '.edit-test-'));
    input = join(dir, 'scene.tsx');
    output = join(dir, 'out.mp4');
    await writeFile(input, 'export const VisualComposition=()=>null');
    vi.stubEnv('VISUAL_CODE_RENDERER_TOKEN', 'x'.repeat(32));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(dir, { force: true, recursive: true });
  });
  it('rejects symlinks out of the workspace before sending a scene', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const link = join(dir, 'outside');
    await symlink('../..', link);
    await expect(runLocalEdit(input, join(link, 'out.mp4'), recipe)).rejects.toThrow('workspace');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not execute code or route it to the cloud when the sandbox is unavailable', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ isReady: false, rendererVersion: version }));
    vi.stubGlobal('fetch', fetch);
    await expect(runLocalEdit(input, output, recipe)).rejects.toThrow('unavailable');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'http://127.0.0.1:8789/health',
      expect.objectContaining({ redirect: 'error' })
    );
    expect(await readdir(dir)).toEqual(['scene.tsx']);
  });
  it('checks receipt identity and rejects truncated output before publishing a file', async () => {
    const hash = (s: string) => createHash('sha256').update(s).digest('hex');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ isReady: true, rendererVersion: version }))
      .mockImplementationOnce(async (_url, { body }) => {
        const { id, sourceCode } = JSON.parse(body);
        return Response.json({
          computeSeconds: 1,
          finishedAt: 2,
          id,
          inputHash: hash(body),
          sourceHash: hash(sourceCode),
          startedAt: 1,
          status: 'completed',
        });
      })
      .mockResolvedValueOnce(new Response(new Uint8Array([0, 0, 0, 4, 0])));
    vi.stubGlobal('fetch', fetch);
    await expect(runLocalEdit(input, output, recipe)).rejects.toThrow('Invalid render frame');
    expect(await readdir(dir)).toEqual(['scene.tsx']);
  });
  it('rejects an invalid interval without invoking ffmpeg', async () => {
    await expect(
      runLocalEdit(input, output, { durationSeconds: 2, operation: 'trim', startSeconds: -1 })
    ).rejects.toThrow('trim interval');
  });
});
