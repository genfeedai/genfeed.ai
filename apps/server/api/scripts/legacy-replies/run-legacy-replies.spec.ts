import { describe, expect, it } from 'vitest';
import { formatCopyReport, parseLegacyRepliesArgs } from './run-legacy-replies';

describe('the legacy replies command', () => {
  it('is a dry run unless --live is given', () => {
    expect(parseLegacyRepliesArgs(['hide'])).toEqual({
      command: 'hide',
      isLive: false,
    });
    expect(parseLegacyRepliesArgs(['undo', '--live'])).toEqual({
      command: 'undo',
      isLive: true,
    });
  });

  it.each([[[]], [['delete']], [['copy', '--Live']], [['--live', 'copy']]])(
    'refuses %j',
    (argv) => {
      expect(() => parseLegacyRepliesArgs(argv)).toThrow('Expected copy');
    },
  );

  it('never prints the id of an organization', () => {
    const [line] = formatCopyReport({
      counts: [
        {
          counts: {
            commentDeleted: 0,
            copied: 2,
            failed: 0,
            threadDeleted: 0,
            threadSegment: 0,
            withoutPlatformId: 0,
          },
          organizationId: 'private-organization-id',
          table: 'posts',
        },
      ],
      failures: [],
    });
    expect(line).toContain('copied=2');
    expect(line).not.toContain('private-organization-id');
  });
});
