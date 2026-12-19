import { describe, expect, it } from 'vitest';
import {
  getCreativeToolPath,
  isConversationPathname,
  parseCreativeToolParam,
  withCreativeToolParam,
} from './creative-tool-panel.constant';

describe('creative tool panel parameter', () => {
  it('reads back the project it wrote and keeps the other parameters', () => {
    const project = { projectId: 'a:b/c', tool: 'editor' } as const;
    const query = withCreativeToolParam('keep=1', project);

    expect(
      parseCreativeToolParam(new URLSearchParams(query).get('tool')),
    ).toEqual(project);
    expect(withCreativeToolParam(query, null)).toBe('keep=1');
  });

  it.each([null, '', 'editor', 'editor:', ':p1', 'toString:p1', 'library:p1'])(
    'opens nothing for %s',
    (value) => {
      expect(parseCreativeToolParam(value)).toBeNull();
    },
  );

  it('links to the tool page of the project', () => {
    expect(getCreativeToolPath({ projectId: 'a/b', tool: 'clipper' })).toBe(
      '/clipper/a%2Fb',
    );
  });

  it.each([
    ['/acme/moonrise/agent/t1', true],
    ['/acme/~/agent', true],
    ['/agent/t1', true],
    ['/acme/moonrise/editor/p1', false],
    ['/acme/agent/posts', false],
    [null, false],
  ])('tells whether %s is a conversation', (pathname, expected) => {
    expect(isConversationPathname(pathname)).toBe(expected);
  });
});
