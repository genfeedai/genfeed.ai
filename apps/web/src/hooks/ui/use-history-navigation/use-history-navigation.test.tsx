// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { useInsertionEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useHistoryNavigation } from './use-history-navigation';

function BackState() {
  return (
    <p>{useHistoryNavigation().canGoBack ? 'can go back' : 'first page'}</p>
  );
}

/** Pushes the way the Next.js router does: inside an insertion effect. */
function Router({ onPush }: { onPush?: () => void }) {
  useInsertionEffect(() => onPush?.(), [onPush]);
  return <BackState />;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('follows an entry the router pushes, without a React error', async () => {
  const navigation = Object.assign(new EventTarget(), {
    canGoBack: false,
    canGoForward: false,
  });
  vi.stubGlobal('navigation', navigation);
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { rerender } = render(<Router />);
  expect(screen.getByText('first page')).toBeInTheDocument();

  await act(async () =>
    rerender(
      <Router
        onPush={() => {
          navigation.canGoBack = true;
          navigation.dispatchEvent(new Event('currententrychange'));
        }}
      />,
    ),
  );

  expect(screen.getByText('can go back')).toBeInTheDocument();
  expect(consoleError).not.toHaveBeenCalled();
});
