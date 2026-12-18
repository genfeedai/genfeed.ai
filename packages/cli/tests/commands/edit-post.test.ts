import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { postsCommand } from '../../src/commands/posts';

const state = vi.hoisted(() => ({
  confirmAnswer: true,
  confirmAsked: [] as string[],
  editAnswer: undefined as unknown,
  json: [] as unknown[],
  lines: [] as unknown[],
  postEdits: [] as {
    id: string;
    options: {
      brandId?: string;
      description?: string;
      label?: string;
      localOnly?: boolean;
    };
  }[],
}));

const platformEdited = vi.hoisted(() => ({
  description: 'Updated LinkedIn copy',
  draftUrl: null,
  editedOnPlatform: true,
  label: null,
  platform: 'linkedin',
  postId: 'post-1',
  publishedUrl: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12345',
}));

vi.mock('@inquirer/prompts', () => ({
  confirm: async (input: { message: string }) => {
    state.confirmAsked.push(input.message);
    return state.confirmAnswer;
  },
}));
vi.mock('ora', () => {
  const spinner = { fail: vi.fn(), start: () => spinner, stop: vi.fn() };
  return { default: () => spinner };
});
vi.mock('../../src/api/client', () => ({ requireAuth: vi.fn().mockResolvedValue('gf_test') }));
vi.mock('../../src/api/posts', () => ({
  deletePost: vi.fn(),
  editPost: async (
    id: string,
    options: {
      brandId?: string;
      description?: string;
      label?: string;
      localOnly?: boolean;
    }
  ) => {
    state.postEdits.push({ id, options });
    return state.editAnswer ?? platformEdited;
  },
  listPosts: vi.fn(),
}));
vi.mock('../../src/ui/theme', () => ({
  formatHeader: (value: string) => value,
  formatLabel: (label: string, value: string) => `${label}: ${value}`,
  formatSuccess: (value: string) => value,
  formatWarning: (value: string) => value,
  print: (value?: unknown) => state.lines.push(value),
  printJson: (value: unknown) => state.json.push(value),
}));
vi.mock('../../src/utils/errors', () => ({
  GenfeedError: class GenfeedError extends Error {},
  handleError: (error: unknown) => {
    throw error;
  },
}));

describe('posts edit command', () => {
  beforeEach(() => {
    state.confirmAnswer = true;
    state.confirmAsked.length = 0;
    state.editAnswer = undefined;
    state.json.length = 0;
    state.lines.length = 0;
    state.postEdits.length = 0;
  });

  it('edits nothing when the person declines confirmation', async () => {
    state.confirmAnswer = false;

    await postsCommand.parseAsync(['edit', 'post-1', '--text', 'New copy'], { from: 'user' });

    expect(state.postEdits).toEqual([]);
    expect(state.lines).toEqual(['Edit cancelled']);
    expect(state.confirmAsked[0]).toContain('on its social network and in Genfeed');
  });

  it('edits on the social network and in Genfeed when confirmed', async () => {
    await postsCommand.parseAsync(
      ['edit', 'post-1', '--text', 'Updated LinkedIn copy', '--force'],
      { from: 'user' }
    );

    expect(state.confirmAsked).toEqual([]);
    expect(state.postEdits).toEqual([
      { id: 'post-1', options: { description: 'Updated LinkedIn copy' } },
    ]);
    expect(state.lines).toEqual([
      'Post edited on linkedin and in Genfeed',
      'ID: post-1',
      'Platform: linkedin',
      'URL: https://www.linkedin.com/feed/update/urn:li:ugcPost:12345',
    ]);
  });

  it('prints the link of a draft the provider holds as a draft link', async () => {
    state.editAnswer = {
      ...platformEdited,
      draftUrl: 'https://dev.to/a/a-title-temp-slug-1',
      platform: 'devto',
      publishedUrl: null,
    };

    await postsCommand.parseAsync(['edit', 'post-1', '--text', 'New copy', '--force'], {
      from: 'user',
    });

    expect(state.lines).toContain('Draft URL: https://dev.to/a/a-title-temp-slug-1');
    expect(state.lines.join('\n')).not.toContain('\nURL:');
  });

  it('updates Genfeed only with --local-only and warns that the network copy was not changed', async () => {
    state.editAnswer = {
      description: 'Updated X copy',
      draftUrl: null,
      editedOnPlatform: false,
      label: null,
      platform: 'twitter',
      postId: 'post-2',
      publishedUrl: 'https://x.com/a/status/123456789',
    };

    await postsCommand.parseAsync(['edit', 'post-2', '--text', 'Updated X copy', '--local-only'], {
      from: 'user',
    });

    expect(state.confirmAsked[0]).toContain("Update Genfeed's stored copy");
    expect(state.postEdits).toEqual([
      { id: 'post-2', options: { description: 'Updated X copy', localOnly: true } },
    ]);
    expect(state.lines).toEqual([
      'Post updated in Genfeed only',
      'Network copy on twitter was not changed by Genfeed',
      'ID: post-2',
      'Platform: twitter',
      'URL: https://x.com/a/status/123456789',
    ]);
  });

  it('reads body text from --text-file and outputs JSON with --json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gf-edit-post-'));
    const filePath = join(dir, 'copy.txt');
    writeFileSync(filePath, 'Line 1\n\nLine 2\n', 'utf8');

    try {
      await postsCommand.parseAsync(
        ['edit', 'post-1', '--text-file', filePath, '--force', '--json'],
        { from: 'user' }
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }

    expect(state.postEdits).toEqual([
      { id: 'post-1', options: { description: 'Line 1\n\nLine 2' } },
    ]);
    expect(state.json).toEqual([platformEdited]);
  });

  it('refuses missing text/title and refuses passing both --text and --text-file', async () => {
    await expect(
      postsCommand.parseAsync(['edit', 'post-1', '--force'], { from: 'user' })
    ).rejects.toThrow('Pass at least one of --text, --text-file or --title');

    await expect(
      postsCommand.parseAsync(
        ['edit', 'post-1', '--text', 'A', '--text-file', 'b.txt', '--force'],
        { from: 'user' }
      )
    ).rejects.toThrow('Pass either --text or --text-file, not both');

    expect(state.postEdits).toEqual([]);
  });
});
