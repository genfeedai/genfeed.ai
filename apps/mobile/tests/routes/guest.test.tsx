import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import Agent from '@/app/(protected)/(tabs)/agent';
import Welcome from '@/app/(protected)/welcome';
import Guest from '@/app/(public)/guest';
import { useMobileAuth } from '@/contexts/auth-context';
import { GuestProvider } from '@/contexts/guest-context';
import { apiRequest } from '@/services/api/base-http.service';
import { tryImage } from '@/services/guest-image.service';
import { notificationsService } from '@/services/notifications.service';

vi.mock('@/services/guest-image.service', () => ({ tryImage: vi.fn() }));
vi.mock('@/services/api/base-http.service', () => ({ apiRequest: vi.fn() }));
vi.mock('@/services/notifications.service', () => ({
  notificationsService: { offerPush: vi.fn() },
}));
const replace = vi.fn();
const token = async () => 'session';
const workspace = {
  access: {
    brandId: 'brand',
    organizationId: 'org',
    isOnboardingCompleted: false,
    creditsBalance: 12,
  },
};
const answerConsent = (answer: 'Allow' | 'Cancel') => {
  const button = vi
    .mocked(Alert.alert)
    .mock.calls.at(-1)?.[2]
    ?.find(({ text }) => text === answer);
  expect(button).toBeDefined();
  act(() => button?.onPress?.());
};
beforeEach(() => {
  Object.assign(Constants.expoConfig?.extra ?? {}, { guestTrialEnabled: true });
  vi.clearAllMocks();
  vi.mocked(useRouter).mockReturnValue({ ...useRouter(), replace });
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    isSignedIn: false,
    getToken: token,
  });
});
it('makes one free image from a suggestion with no paid request', async () => {
  vi.mocked(tryImage).mockResolvedValue({
    status: 'ready',
    imageUrl: 'https://fal.media/image',
  });
  render(
    <GuestProvider>
      <Guest />
    </GuestProvider>,
  );
  fireEvent.click(screen.getByText('Product ad'));
  expect(tryImage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Generate free image'));
  answerConsent('Cancel');
  expect(screen.queryByText('Making your image…')).toBeNull();
  expect(screen.getByLabelText('Prompt').getAttribute('value')).toBe(
    'Make a product ad photo for ',
  );
  fireEvent.click(screen.getByLabelText('Generate free image'));
  answerConsent('Allow');
  expect(await screen.findByLabelText('Your free image')).toBeTruthy();
  expect(tryImage).toHaveBeenCalledWith('Make a product ad photo for');
  expect(screen.queryByLabelText('Generate free image')).toBeNull();
  expect(apiRequest).not.toHaveBeenCalled();
});
it('shows a guest the prompt and no tabs', () => {
  render(
    <GuestProvider>
      <Guest />
    </GuestProvider>,
  );
  expect(screen.getByLabelText('Prompt')).toBeTruthy();
  expect(screen.queryAllByRole('tab')).toEqual([]);
});
it('requires login after a redeemed trial and keeps the prompt', async () => {
  const push = vi.fn();
  vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push });
  vi.mocked(tryImage).mockResolvedValue({ status: 'used' });
  render(
    <GuestProvider>
      <Guest />
    </GuestProvider>,
  );
  fireEvent.click(screen.getByText('Banner'));
  fireEvent.click(screen.getByLabelText('Generate free image'));
  answerConsent('Allow');
  fireEvent.click(await screen.findByLabelText('Sign in to send'));
  expect(push).toHaveBeenCalledWith('/login');
  expect(tryImage).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Prompt').getAttribute('value')).toBe(
    'Make a wide banner for ',
  );
});
it('skips setup for a returning account without writing data', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce({
    access: { isOnboardingCompleted: true },
  });
  render(<Welcome />);
  expect(
    (await screen.findByTestId('redirect')).getAttribute('data-href'),
  ).toBe('/agent');
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
it('restores existing drafts and writes completion only on confirmation', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce({
      result: {
        drafts: [{ postId: 'a', platform: 'instagram', text: 'My campaign' }],
      },
    })
    .mockResolvedValueOnce({});
  render(<Welcome />);
  fireEvent.click(await screen.findByText('Continue'));
  expect(await screen.findByText('My campaign')).toBeTruthy();
  expect(apiRequest).toHaveBeenLastCalledWith(
    'session',
    'onboarding/brands/brand/drafts',
  );
  fireEvent.click(screen.getByText('Finish setup'));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/agent'));
  expect(apiRequest).toHaveBeenLastCalledWith('session', 'users/me', {
    method: 'PATCH',
    body: { isOnboardingCompleted: true },
  });
  expect(notificationsService.offerPush).toHaveBeenCalledWith('session');
});
it('prefills the native brand form and requires a separate action to generate', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({
      status: 'scanned',
      summary: { description: 'Design tools' },
    })
    .mockResolvedValueOnce({
      drafts: [{ postId: 'a', platform: 'linkedin', text: 'Launch day' }],
    });
  render(<Welcome />);
  fireEvent.change(await screen.findByPlaceholderText('example.com'), {
    target: { value: 'example.com' },
  });
  fireEvent.click(screen.getByText('Scan website'));
  answerConsent('Allow');
  expect(await screen.findByDisplayValue('Design tools')).toBeTruthy();
  expect(apiRequest).toHaveBeenLastCalledWith(
    'session',
    'onboarding/brands/brand/scan',
    { method: 'POST', body: { url: 'https://example.com' } },
  );
  fireEvent.change(screen.getByPlaceholderText('Describe your audience'), {
    target: { value: 'Designers' },
  });
  fireEvent.click(screen.getByText('Casual'));
  fireEvent.click(screen.getByText('Create first drafts'));
  expect(await screen.findByText('Launch day')).toBeTruthy();
  expect(apiRequest).toHaveBeenLastCalledWith(
    'session',
    'onboarding/brands/brand/drafts',
    {
      method: 'POST',
      body: {
        context: {
          offer: 'Design tools',
          audience: 'Designers',
          tone: 'casual',
        },
      },
    },
  );
});
it('retries a failed workspace read without marking setup complete', async () => {
  vi.mocked(apiRequest)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(workspace);
  render(<Welcome />);
  expect(await screen.findByText('Offline')).toBeTruthy();
  fireEvent.click(screen.getByText('Retry'));
  expect(await screen.findByText('Introduce your brand')).toBeTruthy();
  expect(screen.queryByText('Offline')).toBeNull();
  expect(apiRequest).toHaveBeenLastCalledWith('session', 'auth/bootstrap');
});
it('returns a guest with a draft to Agent after login without submitting it', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce({
    access: { isOnboardingCompleted: true },
  });
  const page = render(
    <GuestProvider>
      <Guest />
    </GuestProvider>,
  );
  fireEvent.click(screen.getByText('Product ad'));
  page.rerender(
    <GuestProvider>
      <Welcome />
    </GuestProvider>,
  );
  expect(
    (await screen.findByTestId('redirect')).getAttribute('data-href'),
  ).toBe('/agent');
  expect(tryImage).not.toHaveBeenCalled();
});

it('carries the guest prompt into the Agent across sign-in', () => {
  const page = render(
    <GuestProvider>
      <Guest />
    </GuestProvider>,
  );
  fireEvent.change(screen.getByLabelText('Prompt'), {
    target: { value: 'Plan my week' },
  });
  page.rerender(
    <GuestProvider>
      <Agent />
    </GuestProvider>,
  );
  expect(screen.getByDisplayValue('Plan my week')).toBeTruthy();
  expect(tryImage).not.toHaveBeenCalled();
  expect(apiRequest).not.toHaveBeenCalled();
});

it('does not offer a free generation while the device trial is held', () => {
  Object.assign(Constants.expoConfig?.extra ?? {}, {
    guestTrialEnabled: false,
  });
  render(
    <GuestProvider>
      <Guest />
    </GuestProvider>,
  );
  expect(screen.queryByLabelText('Generate free image')).toBeNull();
  expect(screen.getByLabelText('Sign in to send')).toBeTruthy();
});
