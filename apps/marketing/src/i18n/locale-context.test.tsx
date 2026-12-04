import { act, render, screen } from '@testing-library/react';
import { memo, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CHROME_COPY_EN } from './copy/chrome.en';
import {
  MarketingLocaleProvider,
  useChromeCopy,
  useMarketingLocale,
} from './locale-context';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

const MemoLocaleConsumer = memo(function MemoLocaleConsumer({
  onRender,
}: {
  onRender?: () => void;
}) {
  onRender?.();
  const locale = useMarketingLocale();
  const chrome = useChromeCopy();
  return (
    <div data-testid="consumer">
      {locale}:{chrome.topbar.connectAgent}
    </div>
  );
});

function ParentTickHarness({ onRender }: { onRender: () => void }) {
  const [count, setCount] = useState(0);
  return (
    <div>
      <button onClick={() => setCount((current) => current + 1)} type="button">
        Tick {count}
      </button>
      <MarketingLocaleProvider chrome={CHROME_COPY_EN} locale="en">
        <MemoLocaleConsumer onRender={onRender} />
      </MarketingLocaleProvider>
    </div>
  );
}

describe('MarketingLocaleProvider', () => {
  it('provides the active locale and chrome copy without re-rendering memoized consumers on unrelated parent updates', () => {
    let consumerRenders = 0;
    const recordRender = () => {
      consumerRenders += 1;
    };

    render(<ParentTickHarness onRender={recordRender} />);
    expect(screen.getByTestId('consumer')).toHaveTextContent(
      `en:${CHROME_COPY_EN.topbar.connectAgent}`,
    );
    expect(consumerRenders).toBe(1);

    // Triggering an unrelated state update in the parent re-renders
    // MarketingLocaleProvider with the same chrome + locale references; the
    // memoized context value must keep memoized consumers from re-rendering.
    act(() => {
      screen.getByRole('button', { name: 'Tick 0' }).click();
    });
    expect(screen.getByRole('button', { name: 'Tick 1' })).toBeInTheDocument();
    expect(consumerRenders).toBe(1);
  });

  it('propagates updated locale and chrome copy when props change', () => {
    const frenchChrome = {
      ...CHROME_COPY_EN,
      topbar: { ...CHROME_COPY_EN.topbar, connectAgent: 'Connecter un agent' },
    };

    const { rerender } = render(
      <MarketingLocaleProvider chrome={CHROME_COPY_EN} locale="en">
        <MemoLocaleConsumer />
      </MarketingLocaleProvider>,
    );
    expect(screen.getByTestId('consumer')).toHaveTextContent(
      `en:${CHROME_COPY_EN.topbar.connectAgent}`,
    );

    rerender(
      <MarketingLocaleProvider chrome={frenchChrome} locale="fr">
        <MemoLocaleConsumer />
      </MarketingLocaleProvider>,
    );
    expect(screen.getByTestId('consumer')).toHaveTextContent(
      'fr:Connecter un agent',
    );
  });
});
