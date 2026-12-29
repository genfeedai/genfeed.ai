import {
  formatRecheckReport,
  parseRecheckArgs,
  workspaceRef,
} from './recheck-stopped-instagram-posts';

const REF = workspaceRef('org-1');

describe('recheck stopped Instagram posts', () => {
  it('is a dry run unless --live is passed', () => {
    const argv = ['--ownerEmail=owner@example.com', `--workspaces=${REF}`];

    expect(parseRecheckArgs(argv)).toEqual({
      isLive: false,
      ownerEmail: 'owner@example.com',
      workspaceRefs: [REF],
    });
    expect(parseRecheckArgs([...argv, '--live']).isLive).toBe(true);
  });

  it('refuses a run without an owner, a workspace or a known flag', () => {
    const owner = '--ownerEmail=owner@example.com';

    expect(() => parseRecheckArgs([`--workspaces=${REF}`])).toThrow('owner');
    expect(() => parseRecheckArgs([owner, '--live'])).toThrow('--workspaces');
    expect(() => parseRecheckArgs([owner, '--workspaces=org-1'])).toThrow(
      '--workspaces',
    );
    expect(() =>
      parseRecheckArgs([owner, `--workspaces=${REF}`, '--all']),
    ).toThrow('Unknown argument');
  });

  it('keeps posts and workspace ids out of the lines the workflow prints', () => {
    const lines = formatRecheckReport(
      [
        {
          posts: [
            {
              analyticsCollectionError: null,
              brand: { label: 'Private brand' },
              externalShortcode: 'abc',
              id: 'post-1',
              publishedAt: null,
              url: null,
            },
          ],
          ref: REF,
          updated: 0,
        },
      ],
      false,
    );

    expect(
      lines.filter((line) => line.startsWith('instagram-recheck count')),
    ).toEqual([
      `instagram-recheck count workspace=${REF} mode=dry-run matched=1 updated=0`,
    ]);
    expect(REF).not.toContain('org-1');
  });
});
