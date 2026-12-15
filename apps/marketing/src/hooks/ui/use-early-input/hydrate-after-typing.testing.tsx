import { act, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { onTestFinished } from 'vitest';

/** Serves `page` as HTML, types into the named field, then starts React on it. */
export async function hydrateAfterTyping(
  page: ReactElement,
  label: string,
  typed: string,
): Promise<void> {
  const container = document.createElement('div');
  container.innerHTML = renderToString(page);
  document.body.append(container);
  screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label).value =
    typed;

  const root = await act(async () => hydrateRoot(container, page));
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
}
