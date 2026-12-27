import {
  buildQuoteContent,
  findQuoteBlock,
  findQuotedMessage,
  toQuoteLines,
} from '@genfeedai/agent/utils/thread-quote.util';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';

function render(html: string): void {
  document.body.innerHTML = html;
}
const get = (id: string) => document.getElementById(id) as HTMLElement;

function select(from: Node, to: Node): Selection {
  const selection = window.getSelection() as Selection;
  selection.setBaseAndExtent(from, 0, to, to.childNodes.length);
  return selection;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('toQuoteLines', () => {
  it('quotes every line and drops the blank ones', () => {
    expect(toQuoteLines('First\n\n  Second  \r\nThird')).toEqual([
      '> First',
      '> Second',
      '> Third',
    ]);
  });

  it('keeps the cells of a table row on one line', () => {
    expect(toQuoteLines('Publishing\tFailed\t10')).toEqual([
      '> Publishing | Failed | 10',
    ]);
  });
});

describe('buildQuoteContent', () => {
  it('sends as one Markdown quote with the answer under it', () => {
    const editor = new Editor({ extensions: [StarterKit] });
    editor.commands.setContent({
      content: buildQuoteContent('First\nSecond'),
      type: 'doc',
    });
    editor.commands.focus('end');
    editor.commands.insertContent('My answer');

    expect(editor.getText()).toBe('> First\n> Second\n\nMy answer');
    editor.destroy();
  });
});

describe('findQuotedMessage', () => {
  it('accepts a selection inside one message only', () => {
    render(
      '<p id="out">Out</p><div data-message-role="assistant"><p id="a">One</p><p id="b">Two</p></div>',
    );
    expect(findQuotedMessage(select(get('a'), get('b')))).not.toBeNull();
    expect(findQuotedMessage(select(get('out'), get('b')))).toBeNull();
    expect(findQuotedMessage(select(get('a'), get('a')))).not.toBeNull();
  });

  it('ignores a bare cursor', () => {
    render('<div data-message-role="user"><p id="a">One</p></div>');
    const selection = window.getSelection() as Selection;
    selection.collapse(get('a'), 0);
    expect(findQuotedMessage(selection)).toBeNull();
  });
});

describe('findQuoteBlock', () => {
  it('takes the whole row or list item, and leaves controls alone', () => {
    render(
      '<p id="out">Out</p><div data-message-role="assistant"><table><tbody><tr id="row"><td id="cell">A</td><td>B</td></tr></tbody></table><ul><li id="item"><b id="bold">C</b> d <a id="link" href="/x">e</a></li></ul></div>',
    );
    expect(findQuoteBlock(get('cell'))?.id).toBe('row');
    expect(findQuoteBlock(get('bold'))?.id).toBe('item');
    expect(findQuoteBlock(get('link'))).toBeNull();
    expect(findQuoteBlock(get('out'))).toBeNull();
  });
});
