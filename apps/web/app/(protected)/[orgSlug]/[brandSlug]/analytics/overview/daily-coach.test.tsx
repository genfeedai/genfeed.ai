import { queryClientWrapper } from '@app-tests/query-client.harness';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DailyCoach from './daily-coach';

const state = vi.hoisted(() => ({
  isEnabled: false,
  localTime: '22:00',
  timezone: 'Europe/Malta',
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    brandId: 'brand',
    organizationId: 'org',
    isReady: true,
  }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    dailyBrief: async () => ({
      ...state,
      brief: state.isEnabled
        ? { hit: 'Measured high', flop: 'Measured low', nextPost: 'Next idea' }
        : null,
    }),
    saveDailyBrief: async (data: typeof state) => Object.assign(state, data),
  }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
it('keeps the brief off until opted in and reads the saved report', async () => {
  render(<DailyCoach />, { wrapper: queryClientWrapper() });
  const time = await screen.findByDisplayValue('22:00');
  expect(time.closest('section')).not.toHaveClass('p-5');
  expect(screen.queryByText('Measured high')).toBeNull();
  fireEvent.change(time, { target: { value: '19:45' } });
  fireEvent.click(screen.getByText('enable'));
  expect(await screen.findByText('Measured high')).toBeInTheDocument();
  expect(state).toMatchObject({
    brandId: 'brand',
    isEnabled: true,
    localTime: '19:45',
    timezone: 'Europe/Malta',
  });
  fireEvent.click(screen.getByText('disable'));
  expect(await screen.findByText('enable')).toBeInTheDocument();
  expect(screen.queryByText('Measured high')).toBeNull();
});
