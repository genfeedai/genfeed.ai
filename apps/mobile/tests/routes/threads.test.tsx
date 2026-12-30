import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Alert } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { ThreadList } from '@/components/ThreadList';
import { useMobileAuth } from '@/contexts/auth-context';
import { apiRequest } from '@/services/api/base-http.service';
import { threadListSettings } from '@/services/thread-list-settings';

vi.mock('@/services/api/base-http.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiRequest: vi.fn(),
}));
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: async () => ({ brandId: 'brand' }),
}));

const onOpen = vi.fn();
const onPick = vi.fn();
const getToken = async () => 'token';

interface Thread {
  attributes: Record<string, unknown>;
  id: string;
}

interface Request {
  body?: { status: string };
  method?: string;
  params?: { limit: number; owner: string; page: number; status: string };
}

/** The brand's threads as the API keeps them, newest first. */
let threads: Thread[] = [];
let failures: Record<string, string> = {};

const thread = (
  id: string,
  title: string,
  attributes: Record<string, unknown> = {},
): Thread => ({ attributes: { status: 'active', title, ...attributes }, id });

async function answer(_token: string, endpoint: string, options?: object) {
  const { body, method, params } = (options ?? {}) as Request;
  const failure = failures[endpoint];
  delete failures[endpoint];
  if (failure) throw new Error(failure);
  if (endpoint === 'agent/threads/master') return { data: { id: 'master' } };
  if (method === 'PATCH') {
    const id = endpoint.split('/').at(-1);
    const changed = threads.find((item) => item.id === id);
    Object.assign(changed?.attributes ?? {}, body);
    return { data: changed };
  }
  if (!params) throw new Error(`Unexpected ${endpoint}`);
  const { limit, owner, page, status } = params;
  return {
    data: threads
      .filter(
        ({ attributes }) =>
          attributes.status === status &&
          (owner === 'all' ||
            (attributes.accessLevel === 'view') === (owner === 'shared')),
      )
      .slice((page - 1) * limit, page * limit),
  };
}

async function show() {
  const view = render(<ThreadList onOpen={onOpen} onPick={onPick} />);
  await screen.findByRole('button', { name: /^Assistant/ });
  return view;
}

/** What the list shows from top to bottom, without the row menus. */
const rows = () =>
  screen
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? '')
    .filter((label) => label && !/^(Actions for|Filters)/.test(label));

const search = (value: string) =>
  fireEvent.change(screen.getByLabelText('Search threads'), {
    target: { value },
  });

async function choose(title: string, action: string) {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${title}` }));
  const button = vi
    .mocked(Alert.alert)
    .mock.lastCall?.[2]?.find(({ text }) => text === action);
  expect(button).toBeDefined();
  await act(async () => button?.onPress?.());
}

beforeEach(() => {
  vi.clearAllMocks();
  threads = [];
  failures = {};
  vi.mocked(apiRequest).mockImplementation(answer as typeof apiRequest);
  vi.mocked(useMobileAuth).mockReturnValue({ ...useMobileAuth(), getToken });
  threadListSettings.setRowSize('large');
  threadListSettings.setOwner('all' as never);
  threadListSettings.wake([...threadListSettings.getSnapshot().snoozed]);
});

it('puts what needs the person first, then work, reviews and the rest', async () => {
  threads = [
    thread('plain', 'Plain', { lastAssistantPreview: 'All set.' }),
    thread('clips', 'Clips', { runStatus: 'running' }),
    thread('done', 'Poster', {
      attentionState: 'updated',
      lastGeneratedAssetThumbnailUrl: 'https://cdn.genfeed.ai/thumb.webp',
      lastGeneratedAssetUrl: 'https://cdn.genfeed.ai/poster.png',
    }),
    thread('reel', 'Padel reel', {
      lastGeneratedAssetUrl: 'https://cdn.genfeed.ai/reel.webp',
      runStatus: 'waiting_input',
    }),
  ];
  const { container } = await show();
  expect(rows()).toEqual([
    'Assistant, 1 thread needs you',
    'Padel reel, Needs you',
    'Clips, Working',
    'Poster',
    'Plain, All set.',
    'Resolved',
  ]);
  expect(
    screen
      .getAllByText(/^(Needs you|Working|Ready for review|Recent)$/)
      .filter((text) => text.getAttribute('accessibilityrole') === 'header')
      .map((text) => text.textContent),
  ).toEqual(['Needs you', 'Working', 'Ready for review', 'Recent']);
  expect(
    Array.from(container.querySelectorAll('img'), (image) =>
      image.getAttribute('src'),
    ),
  ).toEqual([
    'https://cdn.genfeed.ai/reel.webp',
    'https://cdn.genfeed.ai/thumb.webp',
  ]);
  fireEvent.click(screen.getByText('Padel reel'));
  expect(onOpen).toHaveBeenCalledWith('reel', 'Padel reel');
});

it('searches every page, resolved threads too', async () => {
  threads = [
    ...Array.from({ length: 120 }, (_, i) => thread(`t${i}`, `Post ${i}`)),
    thread('old', 'Padel launch'),
    thread('older', 'Padel teaser', { status: 'archived' }),
  ];
  await show();
  expect(screen.queryByText('Padel launch')).toBeNull();
  search('PADEL');
  expect(await screen.findByText('Padel launch')).toBeTruthy();
  expect(await screen.findByText('Padel teaser')).toBeTruthy();
  expect(screen.queryByText('Post 1')).toBeNull();
  search('nothing like this');
  expect(await screen.findByText('No threads match.')).toBeTruthy();
});

it('loads the next page on request', async () => {
  threads = Array.from({ length: 70 }, (_, i) => thread(`t${i}`, `Post ${i}`));
  await show();
  expect(screen.queryByText('Post 60')).toBeNull();
  fireEvent.click(screen.getByText('Load more'));
  expect(await screen.findByText('Post 60')).toBeTruthy();
  expect(screen.queryByText('Load more')).toBeNull();
});

it('resolves a thread and reopens it', async () => {
  threads = [thread('reel', 'Padel reel')];
  await show();
  await choose('Padel reel', 'Resolve');
  await waitFor(() => expect(screen.queryByText('Padel reel')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Resolved' }));
  expect(await screen.findByText('Padel reel')).toBeTruthy();
  await choose('Padel reel', 'Reopen');
  expect(await screen.findByText('Nothing resolved yet.')).toBeTruthy();
  expect(screen.getByText('Padel reel')).toBeTruthy();
});

it('says why a thread was not resolved, and keeps it', async () => {
  threads = [thread('reel', 'Padel reel')];
  await show();
  failures['agent/threads/reel'] = 'Offline';
  await choose('Padel reel', 'Resolve');
  expect(await screen.findByText('Offline')).toBeTruthy();
  expect(screen.getByText('Padel reel')).toBeTruthy();
});

it('snoozes a working thread until it finishes', async () => {
  threads = [thread('clips', 'Clips', { runStatus: 'running' })];
  const first = await show();
  await choose('Clips', 'Snooze until it finishes');
  expect(rows()).toEqual([
    'Assistant, Runs your threads',
    'Snoozed, 1',
    'Resolved',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Snoozed, 1' }));
  expect(screen.getByText('Clips')).toBeTruthy();

  first.unmount();
  threads = [thread('clips', 'Clips', { attentionState: 'updated' })];
  const second = await show();
  expect(rows()).toEqual(['Assistant, Runs your threads', 'Clips', 'Resolved']);

  second.unmount();
  threads = [thread('clips', 'Clips', { runStatus: 'running' })];
  await show();
  expect(rows()).toContain('Clips, Working');
});

it('filters by owner, and only lets the owner resolve', async () => {
  threads = [
    thread('mine', 'My reel', { accessLevel: 'owner' }),
    thread('shared', 'Team reel', { accessLevel: 'view' }),
  ];
  await show();
  expect(
    screen.getByRole('button', { name: 'Actions for My reel' }),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Actions for Team reel' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Shared with me' }));
  await waitFor(() => expect(screen.queryByText('My reel')).toBeNull());
  expect(screen.getByText('Team reel')).toBeTruthy();
  threads = [];
  fireEvent.click(screen.getByRole('radio', { name: 'Mine' }));
  expect(await screen.findByText('No active threads.')).toBeTruthy();
});

it('shows the date instead of the last words in compact rows', async () => {
  threads = [
    thread('reel', 'Padel reel', {
      lastActivityAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      lastAssistantPreview: 'All set.',
    }),
  ];
  await show();
  expect(screen.getByText('All set.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
  expect(screen.queryByText('All set.')).toBeNull();
  expect(screen.getByText('3d ago')).toBeTruthy();
});

it('opens the Assistant, and says why when it cannot', async () => {
  await show();
  expect(screen.getByText('What do you want to make?')).toBeTruthy();
  failures['agent/threads/master'] = 'Offline';
  fireEvent.click(screen.getByText('Assistant'));
  expect(await screen.findByText('Offline')).toBeTruthy();
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Assistant'));
  await waitFor(() =>
    expect(onOpen).toHaveBeenCalledWith('master', 'Assistant'),
  );
});

it('offers a retry when the threads cannot be loaded', async () => {
  failures['agent/threads'] = 'Offline';
  render(<ThreadList onOpen={onOpen} onPick={onPick} />);
  fireEvent.click(await screen.findByRole('button'));
  expect(await screen.findByText('What do you want to make?')).toBeTruthy();
});
