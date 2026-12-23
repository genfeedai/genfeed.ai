import { AGENT_CONVERSATION_SCROLL_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../../tests/fixtures/composer.browser.css';

it.each(['light', 'dark', 'system'] as const)(
  'keeps the composer fill opaque with the %s preference',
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
      dark ? 'rgb(24, 24, 24)' : 'rgb(237, 237, 237)',
    );
    expect(style.opacity).toBe('1');
    expect(
      getComputedStyle(page.getByRole('button', { name: 'Send' }).element())
        .opacity,
    ).toBe('1');
  },
);

it('fades the last lines above a footer and leaves the end of the scroll clear', async () => {
  await render(
    <div style={{ display: 'flex', flexDirection: 'column', height: 200 }}>
      <div className={AGENT_CONVERSATION_SCROLL_CLASS} data-testid="scroll">
        <div style={{ flexShrink: 0, height: 600 }}>Transcript</div>
        <p data-testid="last-line">Last line</p>
      </div>
      <PromptBarComposer>Prompt</PromptBarComposer>
    </div>,
  );

  const scroll = page.getByTestId('scroll').element();
  const fade = getComputedStyle(scroll).maskImage.match(
    /^linear-gradient\(to top, rgba\(0, 0, 0, 0\), rgb\(0, 0, 0\) (\d+)px\)$/,
  );
  expect(fade).not.toBeNull();
  const fadeHeight = Number(fade?.[1]);

  scroll.scrollTop = scroll.scrollHeight;
  const lastLine = page.getByTestId('last-line').element();
  expect(lastLine.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    scroll.getBoundingClientRect().bottom - fadeHeight,
  );
});

it('stops an item it scrolls to above the fade', async () => {
  await render(
    <div className={AGENT_CONVERSATION_SCROLL_CLASS} data-testid="scroll">
      <div style={{ flexShrink: 0, height: 600 }}>Before</div>
      <p data-testid="target">Target</p>
      <div style={{ flexShrink: 0, height: 600 }}>After</div>
    </div>,
    {
      wrapper: ({ children }) => (
        <div style={{ display: 'flex', flexDirection: 'column', height: 200 }}>
          {children}
        </div>
      ),
    },
  );

  const scroll = page.getByTestId('scroll').element();
  const target = page.getByTestId('target').element();
  target.scrollIntoView({ behavior: 'instant', block: 'nearest' });

  const fadeTop = scroll.getBoundingClientRect().bottom - 32;
  expect(scroll.scrollTop).toBeGreaterThan(0);
  expect(target.getBoundingClientRect().bottom).toBeLessThanOrEqual(fadeTop);
});
