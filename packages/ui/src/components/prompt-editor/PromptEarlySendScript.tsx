/**
 * Runs in the page before React: lights up the send button while there is text,
 * and keeps the first Enter or tap for `PromptEditorField`, which removes the
 * field's `data-prompt-early` mark when it takes over.
 */
function keepEarlySend() {
  const getField = () =>
    document.querySelector<HTMLTextAreaElement>('textarea[data-prompt-early]');
  const getButton = () =>
    document.querySelector<HTMLButtonElement>('button[data-prompt-send]');
  const askToSend = (field: HTMLTextAreaElement) => {
    const button = getButton();
    if (!field.value.trim() || field.dataset.promptEarly === 'send') {
      return;
    }
    field.dataset.promptEarly = 'send';
    field.readOnly = true;
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    }
  };

  document.addEventListener('input', (event) => {
    const field = getField();
    const button = getButton();
    if (field && button && event.target === field) {
      button.disabled = !field.value.trim();
    }
  });
  document.addEventListener(
    'keydown',
    (event) => {
      const field = getField();
      if (
        field &&
        event.target === field &&
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        askToSend(field);
      }
    },
    true,
  );
  document.addEventListener('click', (event) => {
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
      dangerouslySetInnerHTML={{ __html: `(${keepEarlySend.toString()})()` }}
    />
  );
}
