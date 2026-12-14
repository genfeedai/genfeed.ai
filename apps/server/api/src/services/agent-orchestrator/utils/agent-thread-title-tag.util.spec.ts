import {
  createThreadTitleFilter,
  splitThreadTitle,
} from '@api/services/agent-orchestrator/utils/agent-thread-title-tag.util';
import { describe, expect, it } from 'vitest';

const TAGGED_REPLY =
  '<thread_title>Launch Plan Draft</thread_title>\n\n# Plan\n\nIf a < b, ship.';

describe('splitThreadTitle', () => {
  it('separates the title from the reply', () => {
    expect(splitThreadTitle(TAGGED_REPLY)).toEqual({
      content: '# Plan\n\nIf a < b, ship.',
      title: 'Launch Plan Draft',
    });
  });

  it('leaves a reply without a title untouched', () => {
    expect(splitThreadTitle('Use <thread> or <div>.')).toEqual({
      content: 'Use <thread> or <div>.',
      title: null,
    });
  });

  it('reads a title only at the start of the reply', () => {
    const reply = 'On it.\n<thread_title>Launch Plan</thread_title>\n\nDone.';

    expect(splitThreadTitle(reply)).toEqual({ content: reply, title: null });
  });

  it('keeps title tags the reply itself writes', () => {
    expect(
      splitThreadTitle(
        '<thread_title>JSON Example</thread_title>\n{"value":"<thread_title>literal</thread_title>"}',
      ),
    ).toEqual({
      content: '{"value":"<thread_title>literal</thread_title>"}',
      title: 'JSON Example',
    });
  });

  it('shows an unclosed title at the end of the reply as the reply', () => {
    expect(splitThreadTitle('<thread_title>Hello there.')).toEqual({
      content: 'Hello there.',
      title: null,
    });
  });

  it('ends an unclosed title at the line break', () => {
    expect(splitThreadTitle('<thread_title>Launch Plan\nThe reply.')).toEqual({
      content: 'The reply.',
      title: 'Launch Plan',
    });
  });

  it('keeps the first title and leaves a second tag to the reply', () => {
    expect(
      splitThreadTitle(
        '<thread_title>Launch Plan</thread_title><thread_title>Other Name</thread_title>Hi',
      ),
    ).toEqual({
      content: '<thread_title>Other Name</thread_title>Hi',
      title: 'Launch Plan',
    });
  });

  it('treats a run-on unclosed title as reply text', () => {
    const reply = 'word '.repeat(60).trim();

    expect(splitThreadTitle(`<thread_title>${reply}`)).toEqual({
      content: reply,
      title: null,
    });
    expect(splitThreadTitle(`<thread_title>${reply}</thread_title>`)).toEqual({
      content: reply,
      title: null,
    });
  });
});

describe('createThreadTitleFilter', () => {
  it.each([
    TAGGED_REPLY,
    `<thread_title>${'word '.repeat(60)}</thread_title> end`,
    'Prose <thread_title>Late Title</thread_title> and a <thread_ti',
    '  <thread_title>Hello there.',
    '<thread_title>JSON</thread_title>\n{"v":"<thread_title>x</thread_title>"}',
  ])('gives the same result however the reply is cut: %s', (reply) => {
    const whole = splitThreadTitle(reply);

    for (let size = 1; size <= reply.length; size++) {
      const filter = createThreadTitleFilter();
      let visible = '';
      for (let at = 0; at < reply.length; at += size) {
        visible += filter.push(reply.slice(at, at + size));
        // Text once shown is never taken back.
        expect(whole.content.startsWith(visible)).toBe(true);
      }
      visible += filter.flush();
      expect({ content: visible, title: filter.readTitle() }).toEqual(whole);
    }
  });

  it('releases reply text as soon as it arrives', () => {
    const filter = createThreadTitleFilter();

    expect(filter.push('<thread_title>Launch Plan</thread_title>\n')).toBe('');
    expect(filter.push('First')).toBe('First');
    expect(filter.push(' words')).toBe(' words');
  });

  it('holds back only text that could still open the title', () => {
    const filter = createThreadTitleFilter();

    expect(filter.push('<thread')).toBe('');
    expect(filter.push('s are')).toBe('<threads are');
  });
});
