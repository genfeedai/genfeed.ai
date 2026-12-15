import { screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { hydrateAfterTyping } from './hydrate-after-typing.testing';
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
  it('brings text typed before hydration into state', async () => {
    await hydrateAfterTyping(<EmailForm />, 'Email', 'reader@example.com');

    expect(screen.getByRole('textbox')).toHaveValue('reader@example.com');
    expect(screen.getByRole('button')).toBeEnabled();
  });

  it('leaves an untouched field empty', async () => {
    await hydrateAfterTyping(<EmailForm />, 'Email', '');

    expect(screen.getByRole('button')).toBeDisabled();
  });
});
