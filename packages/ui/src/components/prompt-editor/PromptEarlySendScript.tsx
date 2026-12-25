import type { EarlyPrompt } from '@genfeedai/props/prompt-bars/prompt-editor.props';

/**
 * Runs in the page before React: lights up the send button while there is text,
 * and keeps the words and the first Enter or tap for `PromptEditorField`. They
 * are kept outside the field, which React may replace. The field's
 * `data-prompt-early` mark is gone once React has taken over.
 */
function keepEarlyPrompt() {
  // During hydration React can stop events at its root and redraw the field
  // before a document bubble listener ever sees the edit.
  const controller = new AbortController();
  const capture = <K extends keyof DocumentEventMap>(
    type: K,
    listener: (event: DocumentEventMap[K]) => void,
  ) =>
    document.addEventListener(type, listener, {
      capture: true,
      signal: controller.signal,
    });
  const early: EarlyPrompt = {
    controller,
    isFocused: false,
    isSendAsked: false,
  };
  window.__genfeedEarlyPrompt = early;
  const getField = () =>
    document.querySelector<HTMLTextAreaElement>('textarea[data-prompt-early]');
  const getButton = () =>
    document.querySelector<HTMLButtonElement>('button[data-prompt-send]');
  const askToSend = (field: HTMLTextAreaElement) => {
    if (early.isSendAsked || !field.value.trim()) {
      return;
    }
    early.isSendAsked = true;
    field.readOnly = true;
    const button = getButton();
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    }
  };

  capture('focusin', (event) => {
    early.isFocused = event.target === getField();
  });
  capture('pointerdown', (event) => {
    if (event.target !== getField()) {
      early.isFocused = false;
    }
  });
  capture('compositionstart', (event) => {
    const field = getField();
    if (field && event.target === field) {
      early.field = field;
      early.isComposing = true;
    }
  });
  capture('compositionend', (event) => {
    if (event.target === early.field) {
      early.isComposing = false;
    }
  });
  capture('input', (event) => {
    const field = getField();
    if (!field || event.target !== field) {
      return;
    }
    // The selection can still move between the last input and hydration.
    early.field = field;
    const button = getButton();
    if (button) {
      button.disabled = !field.value.trim();
    }
  });
  capture('keydown', (event) => {
    const field = getField();
    if (
      field &&
      event.target === field &&
      event.key === 'Enter' &&
      !event.shiftKey &&
      !early.isComposing &&
      !event.isComposing
    ) {
      event.preventDefault();
      askToSend(field);
    }
  });
  capture('click', (event) => {
    const field = getField();
    if (
      field &&
      event.target instanceof Element &&
      event.target.closest('button[data-prompt-send]')
    ) {
      askToSend(field);
    }
  });
}

/** For a page whose HTML has the prompt bar. Put it before the prompt bar. */
export default function PromptEarlySendScript() {
  return (
    <script
      suppressHydrationWarning
      // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted static script that has to run before React
      dangerouslySetInnerHTML={{ __html: `(${keepEarlyPrompt.toString()})()` }}
    />
  );
}
