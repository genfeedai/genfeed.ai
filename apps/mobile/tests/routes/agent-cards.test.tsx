import { act, fireEvent, render, screen } from '@testing-library/react';
import { useLocalSearchParams } from 'expo-router';
import { Alert, Linking } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Agent from '@/app/(protected)/(tabs)/agent';
import { useMobileAuth } from '@/contexts/auth-context';
import { apiRequest } from '@/services/api/base-http.service';

vi.mock('@/services/api/base-http.service', () => ({ apiRequest: vi.fn() }));
vi.mock('@/services/api/request-scope', () => ({
  clearRequestScope: vi.fn(),
  loadRequestScope: async () => ({ brandId: 'brand' }),
}));

const getToken = async () => 'token';
const NOW = new Date('2027-01-10T12:00:00Z');
const LATER = '2027-01-11T09:30:00.000Z';

interface Press {
  action: string;
  payload: Record<string, unknown>;
}

/** A thread whose reply carries cards. A press is queued, like a message. */
const api = {
  asset: { status: 'processing' } as object,
  cards: [] as object[],
  content: 'Here you go.' as string | null,
  presses: [] as Press[],
  quote: { credits: 12, isAvailable: true, modelKey: 'model-a' } as object,
  refusal: '',
  snapshot: {} as object,
  turns: [] as string[],
};

async function answer(_token: string, endpoint: string, options?: object) {
  const body = (options as { body?: unknown } | undefined)?.body;
  if (endpoint.endsWith('/messages')) {
    return {
      data: [
        {
          attributes: {
            content: api.content,
            metadata: { runId: 'run-0', uiActions: api.cards },
            role: 'assistant',
          },
          id: 'reply',
        },
      ],
    };
  }
  if (endpoint.endsWith('/snapshot')) return api.snapshot;
  if (endpoint.endsWith('/ui-actions')) {
    if (api.refusal) throw new Error(api.refusal);
    api.presses.push(body as Press);
    api.snapshot = { activeRun: { runId: 'press', status: 'queued' } };
    return { executionId: 'press', status: 'queued', threadId: 'thread' };
  }
  if (endpoint.endsWith('/turns')) {
    api.turns.push((body as { content: string }).content);
    return { executionId: 'turn', status: 'queued', threadId: 'thread' };
  }
  if (endpoint === 'router/estimate-generation-credits') return api.quote;
  if (endpoint === 'ingredients/batch') {
    return { data: [{ attributes: api.asset, id: 'asset' }] };
  }
  throw new Error(`Unexpected ${endpoint}`);
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function open(...cards: object[]) {
  api.cards = cards;
  render(<Agent />);
  await wait(0);
}

async function tap(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

/** Agrees to share the prompt with an AI provider, once it is asked. */
async function allow() {
  await act(async () => {
    vi.mocked(Alert.alert)
      .mock.calls.at(-1)?.[2]
      ?.find(({ text }) => text === 'Allow')
      ?.onPress?.();
  });
}

const approval = (data = {}) => ({
  data: {
    approvalId: 'a1',
    brandId: 'brand',
    expiresAt: LATER,
    items: [{ label: 'Account', value: '@padelclub' }],
    sourceActionId: 'mutation-approval:a1',
    status: 'pending',
    summary: 'Rename the campaign',
    ...data,
  },
  id: 'card',
  title: 'Approval',
  type: 'mutation_approval_card',
});

const target = (extra = {}) => ({
  blockers: [],
  credentialId: 'credential',
  id: 'target',
  label: 'Padel Club on Instagram',
  platform: 'instagram',
  settings: { kind: 'reel' },
  visibility: 'public',
  ...extra,
});

const post = (extra = {}) => ({
  contentId: 'content',
  id: 'publish',
  scheduledAt: LATER,
  targets: [target()],
  textContent: 'Doors open Saturday.',
  title: 'Schedule this post',
  type: 'publish_post_card',
  ...extra,
});

const image = {
  generationParams: { aspectRatio: '9:16', prompt: 'A padel court' },
  generationType: 'image',
  id: 'generate',
  title: 'Make this image',
  type: 'generation_action_card',
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Object.assign(api, {
    asset: { status: 'processing' },
    cards: [],
    content: 'Here you go.',
    presses: [],
    quote: { credits: 12, isAvailable: true, modelKey: 'model-a' },
    refusal: '',
    snapshot: {},
    turns: [],
  });
  vi.mocked(Alert.alert).mockClear();
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockImplementation(answer as typeof apiRequest);
  vi.mocked(useLocalSearchParams).mockReturnValue({
    thread: 'thread',
    title: 'Padel club',
  });
  vi.mocked(useMobileAuth).mockReturnValue({ ...useMobileAuth(), getToken });
});

afterEach(() => {
  vi.useRealTimers();
});

it('approves with only the ids the server accepts, once', async () => {
  await open(approval());
  expect(screen.getByText('Rename the campaign')).toBeTruthy();
  expect(screen.getByText('@padelclub')).toBeTruthy();
  await tap('Approve');
  expect(api.presses).toEqual([
    {
      action: 'confirm_mutation',
      payload: { approvalId: 'a1', sourceActionId: 'mutation-approval:a1' },
    },
  ]);
  await tap('Approve');
  expect(api.presses).toHaveLength(1);

  api.cards = [approval({ status: 'approved' })];
  api.snapshot = { activeRun: { runId: 'press', status: 'completed' } };
  await wait(1_500);
  expect(screen.getByText('Approved')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});

it('declines', async () => {
  await open(approval());
  await tap('Decline');
  expect(api.presses[0]?.action).toBe('decline_mutation');
});

it('says why a press was refused and lets the person try again', async () => {
  await open(approval());
  api.refusal = 'This approval is stale.';
  await tap('Approve');
  expect(screen.getByText('This approval is stale.')).toBeTruthy();
  api.refusal = '';
  await tap('Approve');
  expect(api.presses).toHaveLength(1);
});

it('never approves something that expired while it was open', async () => {
  await open(approval({ expiresAt: '2027-01-10T12:01:00Z' }));
  vi.setSystemTime(new Date('2027-01-10T12:02:00Z'));
  await tap('Approve');
  expect(api.presses).toEqual([]);
  await tap('Prepare again');
  expect(api.presses[0]?.action).toBe('reprepare_mutation');
});

it('shows an approved action that failed', async () => {
  await open(
    approval({
      error: 'Account disconnected.',
      executionStatus: 'failed',
      status: 'approved',
    }),
  );
  expect(screen.getByText('Account disconnected.')).toBeTruthy();
});

it('schedules exactly the post the card shows', async () => {
  await open(post());
  await tap('Schedule');
  expect(api.presses[0]).toEqual({
    action: 'confirm_publish_post',
    payload: {
      caption: 'Doors open Saturday.',
      contentId: 'content',
      platforms: ['instagram'],
      scheduledAt: LATER,
      sourceActionId: 'publish',
      targets: [
        {
          caption: 'Doors open Saturday.',
          credentialId: 'credential',
          platform: 'instagram',
          settings: { kind: 'reel' },
          visibility: 'public',
        },
      ],
      visibility: 'public',
    },
  });
});

it.each([
  [
    'has a problem',
    { targets: [target({ blockers: [{ code: 'x', message: 'Too long.' }] })] },
  ],
  ['needs a signature', { targets: [target({ signatureIds: ['s'] })] }],
  ['has no account chosen', { targets: [target({ isSelected: false })] }],
  ['has a time that passed', { scheduledAt: '2027-01-09T09:30:00Z' }],
])('leaves a post that %s to the web', async (_reason, extra) => {
  await open(post(extra));
  expect(screen.queryByRole('button', { name: 'Schedule' })).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByText('Finish it on the web'));
  });
  expect(Linking.openURL).toHaveBeenLastCalledWith(
    'https://app.genfeed.ai/agent/thread',
  );
});

it('does not publish at once a post whose time passed while it was open', async () => {
  await open(post());
  vi.setSystemTime(new Date('2027-01-12T00:00:00Z'));
  await tap('Schedule');
  expect(api.presses).toEqual([]);
  expect(screen.getByText('Finish it on the web')).toBeTruthy();
});

it('does not offer again a post that was already sent', async () => {
  api.snapshot = {
    uiActionRuns: [
      {
        action: 'confirm_publish_post',
        queuedSequence: 1,
        runId: 'r',
        sourceId: 'publish',
        status: 'completed',
        updatedAt: LATER,
      },
    ],
  };
  await open(post());
  expect(screen.getByText('Scheduled')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Schedule' })).toBeNull();
});

it('shows the price before it makes an image, and uses the quoted model', async () => {
  await open(image);
  await tap('Generate for 12 credits');
  expect(api.presses).toEqual([]);
  await allow();
  expect(api.presses[0]).toMatchObject({
    action: 'confirm_generate_media',
    payload: {
      aspectRatio: '9:16',
      generationType: 'image',
      model: 'model-a',
      outputs: 1,
      prompt: 'A padel court',
      sourceActionId: 'generate',
    },
  });
});

it('makes nothing without a price', async () => {
  api.quote = {
    credits: null,
    isAvailable: false,
    modelKey: null,
    unavailableReason: 'Choose another model.',
  };
  await open(image);
  expect(screen.getByText('Choose another model.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Generate/ })).toBeNull();
  api.quote = { credits: 4, isAvailable: true, modelKey: 'model-b' };
  await tap('Try again');
  expect(
    screen.getByRole('button', { name: 'Generate for 4 credits' }),
  ).toBeTruthy();
});

it('leaves a video to the web, where its draft is set up', async () => {
  await open({ ...image, generationType: 'video' });
  expect(screen.getByText('Generate it on the web')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Generate/ })).toBeNull();
  await tap('Decline');
  expect(api.presses[0]).toEqual({
    action: 'decline_generate_media',
    payload: { sourceActionId: 'generate' },
  });
});

it('shows a reply that is only a card, with its picture', async () => {
  api.content = null;
  await open({
    id: 'preview',
    images: ['https://cdn.genfeed.ai/a.png'],
    textContent: 'Doors open Saturday.',
    title: 'Your post',
    type: 'content_preview_card',
  });
  expect(screen.getByText('Doors open Saturday.')).toBeTruthy();
  expect(screen.getByLabelText('Attached image').getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/a.png',
  );
});

it('waits for an image that is still being made', async () => {
  await open({
    assetId: 'asset',
    assetKind: 'image',
    id: 'preview',
    title: 'Your image',
    type: 'content_preview_card',
  });
  expect(screen.getByText('Making the image…')).toBeTruthy();
  api.asset = { cdnUrl: 'https://cdn.genfeed.ai/b.png', status: 'generated' };
  await wait(4_000);
  expect(screen.getByLabelText('Attached image').getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/b.png',
  );
});

it('answers a brief with the same prompt as the web', async () => {
  await open({
    brandRules: [],
    briefId: 'brief-1',
    format: 'video',
    hook: 'The rally nobody expected',
    id: 'brief',
    lengthSeconds: 15,
    scenes: [{ durationSeconds: 3, id: 's1', title: 'Serve' }],
    title: 'Brief',
    type: 'brief_card',
    versionCount: 3,
  });
  expect(screen.getByText('The rally nobody expected')).toBeTruthy();
  expect(screen.getByText('1. Serve')).toBeTruthy();
  await tap('Generate one');
  await allow();
  expect(api.turns[0]).toMatch(/^Generate one version of brief brief-1/);
});

it('opens a card it does not know on the web, and skips broken ones', async () => {
  await open(
    { id: 'voice', title: 'Clone your voice', type: 'voice_clone_card' },
    { title: 'No id' },
    'text' as unknown as object,
  );
  expect(screen.getByText('Clone your voice')).toBeTruthy();
  expect(screen.getByText('Open on the web')).toBeTruthy();
  expect(screen.queryByText('No id')).toBeNull();
});
