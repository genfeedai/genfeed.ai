import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../../tests/fixtures/composer.browser.css';

it.each(['light', 'dark', 'system'] as const)(
  'softens only the dark composer background with the %s preference',
  async (theme) => {
    const system = theme === 'system';
    const dark = system
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : theme === 'dark';

    await render(
      // No color-scheme: the app never sets one, so the fill must not depend on it.
      <div data-theme={system ? undefined : theme}>
        <PromptBarComposer>
          <button type="button">Send</button>
        </PromptBarComposer>
      </div>,
    );

    const shell = page.getByTestId('prompt-bar-composer').element();
    const style = getComputedStyle(shell);
    expect(style.backgroundColor).toBe(
      dark ? 'rgba(31, 31, 31, 0.8)' : 'rgb(237, 237, 237)',
    );
    expect(style.opacity).toBe('1');
    expect(
      getComputedStyle(page.getByRole('button', { name: 'Send' }).element())
        .opacity,
    ).toBe('1');
  },
);
