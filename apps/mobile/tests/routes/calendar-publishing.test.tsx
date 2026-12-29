import { PostCategory, TargetExecutionState } from '@genfeedai/contracts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useRouter } from 'expo-router';
import { Alert, Linking } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import Compose from '@/app/(protected)/compose';
import { monthDays } from '@/components/MonthGrid';
import { StudioProvider } from '@/contexts/studio-context';
import { apiRequest } from '@/services/api/base-http.service';
import { connectionUrl, schedulePost } from '@/services/api/social';
import { scheduleTimeline } from '@/utils/schedule-timeline';

vi.mock('@expo/ui/community/datetime-picker', () => ({
  DateTimePicker: () => null,
}));
vi.mock('@/services/api/base-http.service', () => ({ apiRequest: vi.fn() }));
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: async () => ({ brandId: 'brand', organizationId: 'org' }),
}));
vi.mock('@/contexts/auth-context', () => {
  const getToken = async () => 'token';
  return { useMobileAuth: () => ({ getToken }) };
});
const request = vi.mocked(apiRequest);
beforeEach(() => {
  vi.clearAllMocks();
  request.mockReset();
});

it('aligns leap February with Thursday and ends on the 29th', () => {
  const days = monthDays(new Date(2024, 1, 1));
  expect(days.slice(0, 4)).toEqual([null, null, null, null]);
  expect(days[4]?.getDate()).toBe(1);
  expect(days.at(-1)?.getDate()).toBe(29);
});
it('removes elapsed posts and never copies private fields to the widget', () => {
  const now = new Date(2026, 1, 1, 10);
  const post = {
    id: 'secret',
    description: 'Private caption',
    category: PostCategory.VIDEO,
    scheduledDate: new Date(2026, 1, 1, 11).toISOString(),
    targetExecutionState: TargetExecutionState.SCHEDULED,
  };
  const entries = scheduleTimeline(
    [
      post,
      {
        ...post,
        category: PostCategory.IMAGE,
        targetExecutionState: TargetExecutionState.DRAFT,
      },
    ],
    now,
  );
  expect(entries[0].props.lines).toContain('video');
  expect(entries[1].props.lines).not.toContain('video');
  expect(JSON.stringify(entries)).not.toMatch(/image|secret|Private/);
});
it('only accepts authorization links from the selected provider', async () => {
  for (const url of [
    'https://linkedin.com.example.org',
    'http://linkedin.com',
    'https://x.com',
  ]) {
    request.mockResolvedValueOnce({ data: { attributes: { url } } });
    await expect(connectionUrl('token', 'linkedin')).rejects.toThrow(
      'Unrecognized',
    );
  }
  const url = 'https://www.linkedin.com/oauth/v2/authorization?state=123';
  request.mockResolvedValueOnce({ data: { attributes: { url } } });
  expect(await connectionUrl('token', 'linkedin')).toBe(url);
  expect(request).toHaveBeenLastCalledWith(
    'token',
    'services/linkedin/connect',
    { method: 'POST', body: { brandId: 'brand' } },
  );
});
it('never sends a stale account to a different brand', async () => {
  await expect(
    schedulePost(
      'token',
      {
        id: '1',
        label: 'X',
        platform: 'twitter',
        brandId: 'other',
        ready: true,
      },
      'Hello',
      new Date(Date.now() + 60000),
    ),
  ).rejects.toThrow('brand');
  expect(request).not.toHaveBeenCalled();
});
it('offers only ready accounts and queues one post only after confirmation', async () => {
  const dismissTo = vi.fn();
  vi.mocked(useRouter).mockReturnValue({ ...useRouter(), dismissTo });
  request
    .mockResolvedValueOnce({
      data: ['one', 'two'].map((id) => ({
        id,
        attributes: { platform: 'twitter', username: id },
      })),
    })
    .mockResolvedValueOnce([
      { credentialId: 'one', canSchedule: true },
      { credentialId: 'two', canSchedule: false },
    ])
    .mockResolvedValueOnce({ data: { id: 'scheduled' } })
    .mockResolvedValue({ data: [] });
  render(
    <StudioProvider>
      <Compose />
    </StudioProvider>,
  );
  fireEvent.click(await screen.findByText('X · one'));
  expect(screen.queryByText('X · two')).toBeNull();
  fireEvent.change(screen.getByPlaceholderText('Write a caption…'), {
    target: { value: 'Release day' },
  });
  fireEvent.click(screen.getByText('Review post'));
  const confirm = vi
    .mocked(Alert.alert)
    .mock.calls.at(-1)?.[2]
    ?.find((b) => b.text === 'Schedule');
  expect(
    request.mock.calls.filter(([, path]) => path === 'posts'),
  ).toHaveLength(0);
  await act(async () => {
    confirm?.onPress?.();
    confirm?.onPress?.();
  });
  await waitFor(() => expect(dismissTo).toHaveBeenCalledWith('/schedule'));
  expect(
    request.mock.calls.filter(
      ([, path, opts]) => path === 'posts' && opts?.method === 'POST',
    ),
  ).toEqual([
    [
      'token',
      'posts',
      expect.objectContaining({
        body: expect.objectContaining({
          brandId: 'brand',
          credentialId: 'one',
          description: 'Release day',
          targetExecutionState: 'scheduled',
        }),
      }),
    ],
  ]);
});

it.each([
  ['no account', [], [], /No social account is connected/],
  [
    'an account that cannot publish',
    [{ id: 'one', attributes: { platform: 'twitter', username: 'one' } }],
    [{ credentialId: 'one', canSchedule: false }],
    /need attention/,
  ],
])(
  'sends the user to the web to connect when there is %s',
  async (_name, accounts, readiness, reason) => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push });
    request
      .mockResolvedValueOnce({ data: accounts })
      .mockResolvedValueOnce(readiness);
    render(
      <StudioProvider>
        <Compose />
      </StudioProvider>,
    );
    expect(await screen.findByText(reason)).toBeTruthy();
    fireEvent.click(screen.getByText('Open social accounts on the web'));
    expect(Linking.openURL).toHaveBeenCalledWith(
      'https://app.genfeed.ai/agent?settings=brand%2Faccounts',
    );
    expect(push).not.toHaveBeenCalled();
  },
);
