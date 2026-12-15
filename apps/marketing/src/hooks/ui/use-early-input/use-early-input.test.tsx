import { act, screen } from '@testing-library/react';
import { useState } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useEarlyInput } from './use-early-input';

function EmailForm(): React.ReactElement {
  const [email, setEmail] = useState('');
  const ref = useEarlyInput(setEmail);
  return (
    <form>
      <input
        aria-label="Email"
        ref={ref}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <button disabled={!email} type="submit">
        Subscribe
      </button>
    </form>
  );
}

describe('useEarlyInput', () => {
  let root: Root | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    document.body.innerHTML = '';
  });

  async function hydrateAfterTyping(typed: string): Promise<void> {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<EmailForm />);
    document.body.append(container);
    screen.getByRole<HTMLInputElement>('textbox').value = typed;
    await act(async () => {
      root = hydrateRoot(container, <EmailForm />);
    });
  }

  it('brings text typed before hydration into state', async () => {
    await hydrateAfterTyping('reader@example.com');

    expect(screen.getByRole('textbox')).toHaveValue('reader@example.com');
    expect(screen.getByRole('button')).toBeEnabled();
  });

  it('leaves an untouched field empty', async () => {
    await hydrateAfterTyping('');

    expect(screen.getByRole('button')).toBeDisabled();
  });
});
