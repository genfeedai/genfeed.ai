import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PromptBarSendButton from '@ui/prompt-bars/components/toolbar/PromptBarSendButton';
import PromptEarlySendScript from '@ui/prompt-editor/PromptEarlySendScript';
import PromptEditorField from '@ui/prompt-editor/PromptEditorField';
import { useState } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const onSend = vi.fn();
let container: HTMLElement;
let root: Root | undefined;

function Prompt() {
  const [text, setText] = useState('');
  return (
    <>
      <PromptEditorField
        ariaLabel="Prompt"
        onEarlySend={onSend}
        onEarlyText={setText}
        onEditor={vi.fn()}
        renderEditor={() => null}
      />
      <PromptBarSendButton
        ariaLabel="Send"
        isDisabled={!text.trim()}
        onClick={onSend}
      />
    </>
  );
}

const field = () =>
  screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Prompt' });
const button = () => screen.getByRole('button', { name: 'Send' });
const startReact = () =>
  act(() => {
    root = hydrateRoot(container, <Prompt />);
  });
/** What React does when something above the page changes before its code. */
const redrawPage = () =>
  act(() => {
    container.replaceChildren();
    root = createRoot(container);
    root.render(<Prompt />);
  });

beforeEach(() => {
  // The page as the server sends it, with its script run by the browser.
  const page = document.createElement('div');
  page.innerHTML = renderToString(<PromptEarlySendScript />);
  const script = document.createElement('script');
  script.textContent = page.querySelector('script')?.textContent ?? '';
  container = document.createElement('div');
  container.innerHTML = renderToString(<Prompt />);
  document.body.append(container);
  new Function(script.textContent)();
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
  onSend.mockClear();
});

describe.each([
  ['the field stays', startReact],
  ['React draws a new field', redrawPage],
])('when %s', (_, start) => {
  it.each([
    ['a double tap', () => userEvent.dblClick(button())],
    ['Enter pressed twice', () => userEvent.type(field(), '{Enter}{Enter}')],
  ])('keeps %s from before React and asks to send once', async (_, send) => {
    expect(button()).toBeDisabled();
    await userEvent.type(field(), 'Make a reel');
    expect(button()).toBeEnabled();

    await send();
    expect(button()).toHaveAttribute('aria-busy', 'true');
    expect(field()).toHaveValue('Make a reel');
    expect(onSend).not.toHaveBeenCalled();

    start();
    expect(onSend).toHaveBeenCalledOnce();
    expect(field()).toHaveValue('Make a reel');
  });

  it('replaces only the selected words when typing continues', async () => {
    const prompt = field();
    await userEvent.type(prompt, 'Make an old reel');
    prompt.setSelectionRange(5, 11, 'backward');
    start();

    await userEvent.keyboard('a');
    expect(field()).toHaveValue('Make a reel');
  });

  it('keeps the words and the focus of an unsent message', async () => {
    await userEvent.type(field(), 'Make a reel');
    start();

    expect(field()).toHaveValue('Make a reel');
    expect(field()).toHaveFocus();
    expect(onSend).not.toHaveBeenCalled();
  });
});

// During hydration React can stop these events at the root before it
// replaces the server-rendered textarea.
it.each(['Make ', 'Make a'])(
  'keeps "%s" when hydration intercepts the edit',
  async (prefix) => {
    const intercept = (event: Event) => event.stopPropagation();
    for (const type of ['focusin', 'input']) {
      container.addEventListener(type, intercept, true);
    }
    await userEvent.type(field(), prefix);
    container.removeEventListener('focusin', intercept, true);
    container.removeEventListener('input', intercept, true);
    redrawPage();

    expect(field()).toHaveFocus();
    expect(field()).toHaveValue(prefix);
    await userEvent.keyboard('Make a reel'.slice(prefix.length) + '{Enter}');
    expect(field()).toHaveValue('Make a reel');
    expect(onSend).toHaveBeenCalledOnce();
  },
);

it('keeps composition Enter separate from send across hydration', () => {
  const prompt = field();
  prompt.focus();
  fireEvent.compositionStart(prompt);
  fireEvent.input(prompt, { target: { value: 'に' } });
  fireEvent.keyDown(prompt, { key: 'Enter' });
  expect(button()).not.toHaveAttribute('aria-busy');
  startReact();
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(onSend).not.toHaveBeenCalled();

  fireEvent.input(field(), { target: { value: '日' } });
  fireEvent.compositionEnd(field(), { data: '日' });
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(field()).toHaveValue('日');
  expect(onSend).toHaveBeenCalledOnce();
});

it('sends nothing on its own, and leaves later taps to React', async () => {
  await userEvent.type(field(), '{Enter}Make a reel');
  startReact();
  expect(onSend).not.toHaveBeenCalled();
  expect(button()).toBeEnabled();

  await userEvent.click(button());
  expect(onSend).toHaveBeenCalledOnce();
  expect(button()).not.toHaveAttribute('aria-busy');
});
