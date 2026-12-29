import { describe, expect, it } from 'vitest';
import {
  AGENT_RESULT_MODAL_PARAM,
  buildAgentResultModalHref,
  parseAgentResultTarget,
} from './agent-result-modal.constant';

function readTarget(href: string) {
  return parseAgentResultTarget(
    new URL(href, 'https://app.test').searchParams.get(
      AGENT_RESULT_MODAL_PARAM,
    ),
  );
}

describe('agent result modal', () => {
  it('opens a result in place of any other modal and keeps the rest', () => {
    const href = buildAgentResultModalHref(
      '/acme/moonrise/agent/t1',
      'keep=1&settings=profile&settings=brand%2Faccounts&workflow-canvas=wf-1',
      { id: 'asset_1', kind: 'media' },
    );

    const { pathname, searchParams } = new URL(href, 'https://app.test');
    expect(pathname).toBe('/acme/moonrise/agent/t1');
    expect([...searchParams.keys()]).toEqual([
      'keep',
      AGENT_RESULT_MODAL_PARAM,
    ]);
    expect(readTarget(href)).toEqual({ id: 'asset_1', kind: 'media' });
  });

  it('closes back to the page it opened over', () => {
    expect(
      buildAgentResultModalHref('/t1', 'keep=1&result=media%3Aa', null),
    ).toBe('/t1?keep=1');
    expect(buildAgentResultModalHref('/t1', 'result=media%3Aa', null)).toBe(
      '/t1',
    );
  });

  it.each([
    ['post:p1', { id: 'p1', kind: 'post' }],
    ['analytics:30d', { id: '30d', kind: 'analytics' }],
    ['trends:tiktok', { id: 'tiktok', kind: 'trends' }],
  ])('reads %s', (value, target) => {
    expect(parseAgentResultTarget(value)).toEqual(target);
  });

  it.each([
    null,
    '',
    'media',
    'media:',
    'other:a',
    'media:a:b',
    'media:../a',
    'analytics:5d',
    'analytics:constructor',
  ])('ignores %s', (value) => {
    expect(parseAgentResultTarget(value)).toBeNull();
  });
});
