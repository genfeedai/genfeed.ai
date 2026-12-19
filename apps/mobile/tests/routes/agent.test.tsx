import { fireEvent, render, screen } from '@testing-library/react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import Agent from '@/app/(protected)/(tabs)/agent';
import { useMobileAuth } from '@/contexts/auth-context';
import { apiRequest } from '@/services/api/base-http.service';

vi.mock('@/services/api/base-http.service', () => ({ apiRequest: vi.fn() }));
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: async () => ({ brandId: 'brand' }),
}));

const getToken = async () => 'token';
const history = {
  data: [
    { id: '1', attributes: { role: 'user', content: 'Plan my week' } },
    { id: '2', attributes: { role: 'tool', content: 'internal' } },
    { id: '3', attributes: { role: 'assistant', content: 'Here it is.' } },
  ],
};

function allowSharing() {
  vi.mocked(Alert.alert)
    .mock.calls.at(-1)?.[2]
    ?.find((button) => button.text === 'Allow')
    ?.onPress?.();
}

beforeEach(() => {
  vi.mocked(Alert.alert).mockClear();
  vi.mocked(apiRequest).mockReset();
  vi.mocked(useLocalSearchParams).mockReturnValue({});
  vi.mocked(useMobileAuth).mockReturnValue({ ...useMobileAuth(), getToken });
});

it('keeps follow-ups in the returned thread and restores a failed draft', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({
      threadId: 'thread',
      message: { content: 'Here is a plan.' },
    })
    .mockRejectedValueOnce(new Error('Offline'));
  render(<Agent />);
  const input = screen.getByPlaceholderText('Describe it');
  const send = screen.getByRole('button', { name: 'Send' });
  fireEvent.change(input, { target: { value: 'Plan my week' } });
  fireEvent.click(send);
  allowSharing();
  expect(await screen.findByText('Here is a plan.')).toBeTruthy();
  expect(apiRequest).toHaveBeenCalledWith(
    'token',
    'agent/threads/turns',
    expect.objectContaining({
      body: expect.objectContaining({
        brandId: 'brand',
        content: 'Plan my week',
      }),
    }),
  );
  fireEvent.change(input, { target: { value: 'Add Friday' } });
  fireEvent.click(send);
  expect(await screen.findByText('Offline')).toBeTruthy();
  expect(apiRequest).toHaveBeenCalledWith(
    'token',
    'agent/threads/thread/turns',
    {
      method: 'POST',
      body: { content: 'Add Friday', clientRequestId: expect.any(String) },
    },
  );
  expect(screen.getByDisplayValue('Add Friday')).toBeTruthy();
});

it('keeps the message local if the user declines AI sharing', () => {
  render(<Agent />);
  const input = screen.getByPlaceholderText('Describe it');
  fireEvent.change(input, { target: { value: 'My private draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  const cancel = vi
    .mocked(Alert.alert)
    .mock.calls.at(-1)?.[2]
    ?.find((button) => button.style === 'cancel');
  expect(cancel).toBeDefined();
  cancel?.onPress?.();
  expect(apiRequest).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('My private draft')).toBeTruthy();
});

it('fills the draft from a suggestion that shows its output, and sends nothing', () => {
  const { container } = render(<Agent />);
  expect(screen.getByText('What do you want to make?')).toBeTruthy();
  const cards = container.querySelectorAll('img');
  expect(cards).toHaveLength(4);
  for (const card of cards) {
    expect(card.getAttribute('src')).toMatch(
      /^https:\/\/cdn\.genfeed\.ai\/assets\/.+\.webp$/,
    );
  }
  fireEvent.click(
    screen.getByRole('button', { name: 'Make a YouTube thumbnail' }),
  );
  expect(
    screen.getByPlaceholderText('Describe it').getAttribute('value'),
  ).toContain('YouTube thumbnail');
  expect(apiRequest).not.toHaveBeenCalled();
});

it('reopens a thread with its messages and answers in it without naming a brand', async () => {
  vi.mocked(useLocalSearchParams).mockReturnValue({
    thread: 'old',
    title: 'Padel club',
  });
  vi.mocked(apiRequest)
    .mockResolvedValueOnce(history)
    .mockResolvedValueOnce({ threadId: 'old', message: { content: 'Done.' } });
  render(<Agent />);
  expect(await screen.findByText('Here it is.')).toBeTruthy();
  expect(screen.getByText('Padel club')).toBeTruthy();
  expect(screen.queryByText('internal')).toBeNull();
  expect(screen.queryByText('What do you want to make?')).toBeNull();
  fireEvent.change(
    screen.getByPlaceholderText('Reply, or ask for something else'),
    { target: { value: 'Add Friday' } },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  allowSharing();
  expect(await screen.findByText('Done.')).toBeTruthy();
  expect(apiRequest).toHaveBeenLastCalledWith(
    'token',
    'agent/threads/old/turns',
    {
      method: 'POST',
      body: { content: 'Add Friday', clientRequestId: expect.any(String) },
    },
  );
});

it('asks for AI sharing once, not again in the next thread', async () => {
  vi.mocked(apiRequest).mockResolvedValue({
    threadId: 'thread',
    message: { content: 'Done.' },
  });
  const { rerender } = render(<Agent />);
  const send = () => {
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Plan my week' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  };
  send();
  allowSharing();
  expect(await screen.findByText('Done.')).toBeTruthy();
  vi.mocked(useLocalSearchParams).mockReturnValue({ fresh: '1' });
  rerender(<Agent />);
  expect(screen.queryByText('Done.')).toBeNull();
  send();
  expect(await screen.findByText('Done.')).toBeTruthy();
  expect(Alert.alert).toHaveBeenCalledTimes(1);
});

it('does not send into a thread whose messages failed to load', async () => {
  vi.mocked(useLocalSearchParams).mockReturnValue({ thread: 'old' });
  vi.mocked(apiRequest)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(history);
  render(<Agent />);
  expect(await screen.findByText('Offline')).toBeTruthy();
  fireEvent.change(
    screen.getByPlaceholderText('Reply, or ask for something else'),
    { target: { value: 'Add Friday' } },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(apiRequest).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Retry'));
  expect(await screen.findByText('Here it is.')).toBeTruthy();
});

it('opens the thread list and starts a new thread', () => {
  const push = vi.fn();
  const setParams = vi.fn();
  vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push, setParams });
  render(<Agent />);
  fireEvent.click(screen.getByRole('button', { name: 'Threads' }));
  expect(push).toHaveBeenCalledWith('/threads');
  fireEvent.click(screen.getByRole('button', { name: 'New thread' }));
  expect(setParams).toHaveBeenCalledWith(
    expect.objectContaining({ thread: '', title: '' }),
  );
});
