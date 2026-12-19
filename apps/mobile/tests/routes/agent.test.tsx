import { fireEvent, render, screen } from '@testing-library/react';
import { Alert } from 'react-native';
import { expect, it, vi } from 'vitest';
import Agent from '@/app/(protected)/(tabs)/agent';
import { useMobileAuth } from '@/contexts/auth-context';
import { apiRequest } from '@/services/api/base-http.service';

vi.mock('@/services/api/base-http.service', () => ({ apiRequest: vi.fn() }));
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: async () => ({ brandId: 'brand' }),
}));
it('keeps follow-ups in the returned thread and restores a failed draft', async () => {
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    getToken: async () => 'token',
  });
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({
      threadId: 'thread',
      message: { content: 'Here is a plan.' },
    })
    .mockRejectedValueOnce(new Error('Offline'));
  render(<Agent />);
  const input = screen.getByPlaceholderText('Ask Genfeed…');
  const send = screen.getByRole('button', { name: 'Send' });
  fireEvent.change(input, { target: { value: 'Plan my week' } });
  fireEvent.click(send);
  vi.mocked(Alert.alert)
    .mock.calls.at(-1)?.[2]
    ?.find((button) => button.text === 'Allow')
    ?.onPress?.();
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
    expect.anything(),
  );
  expect(screen.getByDisplayValue('Add Friday')).toBeTruthy();
});

it('keeps the message local if the user declines AI sharing', () => {
  vi.mocked(apiRequest).mockClear();
  render(<Agent />);
  const input = screen.getByPlaceholderText('Ask Genfeed…');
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
