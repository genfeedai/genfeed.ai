import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ProtectedLayout from '@/app/(protected)/_layout';
import TabsLayout from '@/app/(protected)/(tabs)/_layout';
import Schedule from '@/app/(protected)/(tabs)/schedule';
import { useMobileAuth } from '@/contexts/auth-context';
import { apiRequest } from '@/services/api/base-http.service';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('@/services/api/base-http.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiRequest: vi.fn(),
}));

/** Draws each screen's header the way the navigators do. */
vi.mock('expo-router', async () => {
  const { createContext, useContext } = await import('react');
  interface Options {
    headerRight?: () => ReactNode;
    headerShown?: boolean;
    title?: string;
  }
  const Shared = createContext<Options>({});
  const Navigator = ({
    children,
    screenOptions = {},
  }: {
    children: ReactNode;
    screenOptions?: Options;
  }) => <Shared.Provider value={screenOptions}>{children}</Shared.Provider>;
  const Screen = ({ options = {} }: { options?: Options }) => {
    const { headerRight, headerShown, title } = {
      ...useContext(Shared),
      ...options,
    };
    if (headerShown === false) return null;
    return (
      <section aria-label={title}>
        {title}
        {headerRight?.()}
      </section>
    );
  };
  const navigator = Object.assign(Navigator, { Screen });
  return {
    Redirect: () => null,
    Stack: navigator,
    Tabs: navigator,
    useFocusEffect: vi.fn(),
    useRouter: () => ({ push }),
  };
});

const getToken = async () => 'token';

async function answer(_token: string, endpoint: string) {
  if (endpoint === 'auth/bootstrap') {
    return { access: { brandId: 'one', organizationId: 'acme' } };
  }
  if (endpoint === 'organizations') {
    const brands = [{ id: 'one', label: 'Acme One', logoUrl: null, slug: '1' }];
    return [{ brands, id: 'acme', label: 'Acme' }];
  }
  return { data: [] };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 2, 11, 9), toFake: ['Date'] });
  push.mockClear();
  vi.mocked(apiRequest).mockImplementation(answer as typeof apiRequest);
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    getToken,
    isLoaded: true,
    isSignedIn: true,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const header = (title: string) =>
  within(screen.getByRole('region', { name: title }));

it('lets people change workspace from every tab', () => {
  render(<TabsLayout />);
  for (const title of ['Agent', 'Calendar', 'Create', 'More']) {
    fireEvent.click(
      header(title).getByRole('button', { name: 'Choose workspace' }),
    );
    expect(push).toHaveBeenLastCalledWith('/workspace');
  }
  expect(push).toHaveBeenCalledTimes(4);
});

it('names the current brand on the pages that list its work', async () => {
  await act(async () => void render(<ProtectedLayout />));
  for (const title of ['Library', 'Review', 'Analytics']) {
    expect(
      header(title).getByRole('button', {
        name: 'Change workspace, now Acme One',
      }),
    ).toBeTruthy();
  }
  expect(header('New post').queryByRole('button')).toBeNull();
});

it('leaves the space at the top of the calendar to the header', async () => {
  const { container } = await act(async () => render(<Schedule />));
  expect(screen.getByRole('button', { name: 'Show month' })).toBeTruthy();
  // `edges` marks a safe area, which would add that space a second time.
  expect(container.querySelector('[edges]')).toBeNull();
});

it('centers the number of the chosen day in a round mark', async () => {
  await act(async () => render(<Schedule />));
  const day = screen.getByRole('button', { name: 'Wed Mar 11 2026, 0 posts' });
  const mark = within(day).getByText('11').parentElement;
  const { alignItems, borderRadius, height, justifyContent, width } =
    mark?.style ?? {};
  expect({ alignItems, justifyContent }).toEqual({
    alignItems: 'center',
    justifyContent: 'center',
  });
  expect(height).toMatch(/px$/);
  expect(width).toBe(height);
  expect(Number.parseFloat(borderRadius ?? '')).toBe(
    Number.parseFloat(height ?? '') / 2,
  );
});
