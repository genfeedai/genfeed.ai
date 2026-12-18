import { fireEvent, render, screen } from '@testing-library/react';
import { useLocalSearchParams } from 'expo-router';
import { beforeEach, expect, it, vi } from 'vitest';
import Tool from '@/app/(protected)/tools/[tool]';
import { useMobileAuth } from '@/contexts/auth-context';
import { apiRequest } from '@/services/api/base-http.service';

vi.mock('@/services/api/base-http.service', () => ({ apiRequest: vi.fn() }));
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: async () => ({ brandId: 'brand' }),
}));
beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    getToken: async () => 'token',
  });
});
it('searches native tools without opening a browser', () => {
  vi.mocked(useLocalSearchParams).mockReturnValue({ tool: 'all-apps' });
  render(<Tool />);
  fireEvent.change(screen.getByPlaceholderText('Search apps'), {
    target: { value: 'Editor' },
  });
  expect(screen.getByText('Editor')).toBeTruthy();
  expect(screen.queryByText('Analytics')).toBeNull();
});
it('recovers after a failed request and leaves the trend draft unsent', async () => {
  vi.mocked(useLocalSearchParams).mockReturnValue({ tool: 'discovery' });
  vi.mocked(apiRequest)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({
      trends: [{ id: 'one', topic: 'New cameras', mentions: 88 }],
    });
  render(<Tool />);
  expect(await screen.findByText('Offline')).toBeTruthy();
  fireEvent.click(screen.getByText('Refresh'));
  fireEvent.click(await screen.findByText('New cameras'));
  fireEvent.click(screen.getByText('Draft with Agent'));
  expect(
    screen.getByDisplayValue('Draft a post about New cameras'),
  ).toBeTruthy();
  expect(apiRequest).toHaveBeenLastCalledWith('token', '/trends/discovery', {
    params: { brandId: 'brand' },
  });
});
it('opens a conversation in scope and returns to the inbox', async () => {
  vi.mocked(useLocalSearchParams).mockReturnValue({ tool: 'messages' });
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({
      data: [{ id: 'one', attributes: { participantName: 'Alex' } }],
    })
    .mockResolvedValueOnce({
      data: [{ id: 'two', attributes: { senderName: 'Alex', body: 'Hello' } }],
    });
  render(<Tool />);
  fireEvent.click(await screen.findByText('Alex'));
  expect(await screen.findByText('Hello')).toBeTruthy();
  expect(apiRequest).toHaveBeenLastCalledWith(
    'token',
    '/messages/one/messages',
    { params: { brandId: 'brand', limit: 50 } },
  );
  fireEvent.click(screen.getByText('Back to conversations'));
  expect(screen.getByText('Conversations')).toBeTruthy();
});
