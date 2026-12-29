import type { BrowserMcpKey } from '@genfeedai/local-server';
import type { BrowserElementFacts, BrowserPageContent } from './browser.types';

export type PageCommand =
  | { type: 'read' }
  | { ref: number; type: 'inspect' }
  | { type: 'inspect-focused' }
  | { fingerprint: string; ref: number; type: 'click' }
  | { fingerprint: string | null; key: BrowserMcpKey; type: 'press' }
  | { ref: number; shouldClear: boolean; type: 'focus' }
  | { direction: 'down' | 'up'; type: 'scroll' };

export interface PageResult {
  content?: BrowserPageContent;
  facts?: BrowserElementFacts;
  isDone?: boolean;
}

/**
 * Runs inside the page, in an isolated world the page's own scripts cannot
 * see or change. It is sent as source text, so it may use nothing from this
 * module. A click or Enter is checked and made in one step: the page cannot
 * swap the control in between.
 */
function runPageCommand(command: PageCommand): PageResult {
  const MAX_ELEMENTS = 250;
  const MAX_TEXT = 12_000;
  const CONTROLS =
    'a[href],button,input,textarea,select,summary,[contenteditable=""],[contenteditable="true"],[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="switch"],[role="radio"],[role="textbox"],[role="combobox"]';
  const TEXT_INPUTS = ['email', 'number', 'search', 'tel', 'text', 'url', ''];
  const world = globalThis as typeof globalThis & {
    genfeedControls?: Element[];
  };

  const squash = (value: string | null | undefined, max: number): string =>
    (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

  const isVisible = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };

  const collect = (root: Document | ShadowRoot, found: Element[]): void => {
    for (const element of root.querySelectorAll('*')) {
      if (element.matches(CONTROLS)) found.push(element);
      if (element.shadowRoot) collect(element.shadowRoot, found);
    }
  };

  const isEditable = (element: Element): boolean => {
    if (element instanceof HTMLTextAreaElement)
      return !element.disabled && !element.readOnly;
    if (element instanceof HTMLInputElement)
      return (
        !element.disabled &&
        !element.readOnly &&
        TEXT_INPUTS.includes(element.getAttribute('type')?.toLowerCase() ?? '')
      );
    return element instanceof HTMLElement && element.isContentEditable;
  };

  const readValue = (element: Element): string => {
    if (element instanceof HTMLInputElement)
      return element.type === 'password' ? '' : element.value;
    if (element instanceof HTMLTextAreaElement) return element.value;
    // biome-ignore lint/performance/useDomNodeTextContent: line breaks of a draft only exist in the rendered text
    return element instanceof HTMLElement ? element.innerText : '';
  };

  const nameOf = (element: Element): string => {
    const labelledBy = (element.getAttribute('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => (id ? document.getElementById(id)?.textContent : ''))
      .join(' ');
    const label =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
        ? element.labels?.[0]?.textContent
        : element.textContent;
    for (const candidate of [
      element.getAttribute('aria-label'),
      labelledBy,
      label,
      element.getAttribute('placeholder'),
      element.getAttribute('title'),
      element.querySelector('img[alt]')?.getAttribute('alt'),
      element instanceof HTMLInputElement && element.type === 'submit'
        ? element.value
        : '',
    ]) {
      const name = squash(candidate, 120);
      if (name) return name;
    }
    return '';
  };

  /** The text that would go out with this control: its form or dialog. */
  const draftOf = (element: Element): string => {
    let scope: Element | null = element;
    while (scope) {
      const drafts = [
        ...(isEditable(scope) ? [scope] : []),
        ...scope.querySelectorAll('input,textarea,[contenteditable]'),
      ]
        .filter((field) => isEditable(field) && isVisible(field))
        .map((field) => readValue(field).trim())
        .filter(Boolean);
      if (drafts.length) return [...new Set(drafts)].join('\n\n');
      if (scope.matches('form,dialog,[role="dialog"],article,main,body')) break;
      const root = scope.getRootNode();
      scope =
        scope.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    return '';
  };

  const describe = (element: Element): BrowserElementFacts => {
    const tag = element.tagName.toLowerCase();
    const role = (element.getAttribute('role') ?? '').trim().toLowerCase();
    const href = element instanceof HTMLAnchorElement ? element.href : '';
    const type = (element.getAttribute('type') ?? '').toLowerCase();
    const name = nameOf(element);
    const testId = element.getAttribute('data-testid') ?? '';
    const draft = draftOf(element);
    const popup = element.getAttribute('aria-haspopup');
    const [page, linked] = [location.href, href].map(
      (url) => url.split('#')[0] ?? '',
    );
    return {
      draft,
      fingerprint: JSON.stringify([page, tag, role, name, testId, href, draft]),
      hasPopup: popup !== null && popup !== 'false',
      href,
      isDownload: element.hasAttribute('download'),
      isEditable: isEditable(element),
      isPassword: type === 'password',
      isSamePageLink: href !== '' && linked === page,
      // A button in a form submits it unless it says otherwise.
      isSubmit:
        type === 'submit' ||
        type === 'image' ||
        (element instanceof HTMLButtonElement &&
          element.form !== null &&
          element.type === 'submit'),
      isToggle:
        element.hasAttribute('aria-pressed') ||
        element.hasAttribute('aria-checked') ||
        type === 'checkbox' ||
        type === 'radio' ||
        tag === 'select' ||
        ['checkbox', 'option', 'radio', 'switch'].includes(role),
      name,
      role,
      tag,
      testId,
    };
  };

  const isUsable = (element: Element | undefined): element is HTMLElement =>
    element instanceof HTMLElement && element.isConnected && isVisible(element);

  if (command.type === 'read') {
    const found: Element[] = [];
    collect(document, found);
    const controls = found.filter(isVisible).slice(0, MAX_ELEMENTS);
    world.genfeedControls = controls;
    return {
      content: {
        elements: controls.map((element, index) => {
          const facts = describe(element);
          const kind = facts.isPassword
            ? 'password'
            : facts.isEditable
              ? 'text field'
              : facts.role || (facts.tag === 'a' ? 'link' : facts.tag);
          const value = facts.isEditable ? squash(readValue(element), 200) : '';
          const states = [
            element.getAttribute('aria-pressed') === 'true' ? 'pressed' : '',
            element.getAttribute('aria-expanded') === 'true' ? 'open' : '',
            element.matches(':disabled,[aria-disabled="true"]')
              ? 'disabled'
              : '',
          ].filter(Boolean);
          return [
            `[${String(index + 1)}] ${kind} ${JSON.stringify(facts.name)}`,
            value ? `value=${JSON.stringify(value)}` : '',
            facts.href ? `-> ${facts.href.slice(0, 200)}` : '',
            states.length ? `(${states.join(', ')})` : '',
          ]
            .filter(Boolean)
            .join(' ');
        }),
        // biome-ignore lint/performance/useDomNodeTextContent: hidden text and scripts must stay out
        text: (document.body?.innerText ?? '')
          .replace(/\n{3,}/g, '\n\n')
          .slice(0, MAX_TEXT),
      },
    };
  }

  if (command.type === 'scroll') {
    const distance = Math.round(innerHeight * 0.8);
    scrollBy({ top: command.direction === 'down' ? distance : -distance });
    return { isDone: true };
  }

  if (command.type === 'inspect-focused' || command.type === 'press') {
    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement)
      focused = focused.shadowRoot.activeElement;
    const isControl = focused !== null && focused !== document.body;
    if (command.type === 'inspect-focused')
      return focused && isControl ? { facts: describe(focused) } : {};

    const target = focused ?? document.body;
    if (
      command.key === 'Enter' &&
      (!isControl || describe(target).fingerprint !== command.fingerprint)
    )
      return {};
    const keyCodes = { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27 };
    const init = {
      bubbles: true,
      cancelable: true,
      code: command.key,
      composed: true,
      key: command.key,
      keyCode: keyCodes[command.key],
    };
    let isHandled = !target.dispatchEvent(new KeyboardEvent('keydown', init));
    if (command.key === 'Enter' && !isHandled) {
      isHandled = !target.dispatchEvent(new KeyboardEvent('keypress', init));
      // A scripted key has no default action, so do what the browser would.
      if (!isHandled && target instanceof HTMLInputElement)
        target.form?.requestSubmit();
      else if (!isHandled && isEditable(target))
        document.execCommand('insertLineBreak');
      else if (!isHandled && target instanceof HTMLElement) target.click();
    }
    target.dispatchEvent(new KeyboardEvent('keyup', init));
    return { isDone: true };
  }

  const element = world.genfeedControls?.[command.ref - 1];
  if (!isUsable(element)) return {};
  if (command.type === 'inspect') return { facts: describe(element) };

  if (command.type === 'focus') {
    const facts = describe(element);
    if (!facts.isEditable || facts.isPassword) return { facts };
    element.scrollIntoView({ block: 'center' });
    element.focus();
    if (command.shouldClear) document.execCommand('selectAll');
    return { facts, isDone: element.matches(':focus,:focus-within') };
  }

  if (
    describe(element).fingerprint !== command.fingerprint ||
    element.matches(':disabled,[aria-disabled="true"]')
  )
    return {};
  element.scrollIntoView({ block: 'center' });
  const box = element.getBoundingClientRect();
  const point = {
    bubbles: true,
    button: 0,
    cancelable: true,
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
    composed: true,
    view: window,
  };
  element.dispatchEvent(new PointerEvent('pointerdown', point));
  element.dispatchEvent(new MouseEvent('mousedown', point));
  if (isEditable(element)) element.focus();
  element.dispatchEvent(new PointerEvent('pointerup', point));
  element.dispatchEvent(new MouseEvent('mouseup', point));
  element.click();
  return { isDone: true };
}

export function buildPageScript(command: PageCommand): string {
  return `(${runPageCommand.toString()})(${JSON.stringify(command)})`;
}
