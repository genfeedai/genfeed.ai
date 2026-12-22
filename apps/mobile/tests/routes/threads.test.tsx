import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRouter } from 'expo-router';
import { beforeEach, expect, it, vi } from 'vitest';
import Threads from '@/app/(protected)/threads';
import { useMobileAuth } from '@/contexts/auth-context';
import { apiRequest } from '@/services/api/base-http.service';

vi.mock('@/services/api/base-http.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiRequest: vi.fn(),
}));
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: async () => ({ brandId: 'brand' }),
}));

const dismissTo = vi.fn();
const getToken = async () => 'token';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiRequest).mockReset();
  vi.mocked(useRouter).mockReturnValue({ ...useRouter(), dismissTo });
  vi.mocked(useMobileAuth).mockReturnValue({ ...useMobileAuth(), getToken });
});

it('lists the brand threads with picture and status, Assistant first', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce({
    data: [
      {
        id: 'reel',
        attributes: {
          title: 'Padel reel',
          runStatus: 'waiting_input',
          lastGeneratedAssetUrl: 'https://cdn.genfeed.ai/reel.webp',
        },
      },
      { id: 'clips', attributes: { title: 'Clips', runStatus: 'running' } },
      {
        id: 'portrait',
        attributes: {
          title: 'Portrait',
          lastGeneratedAssetThumbnailUrl:
            'https://cdn.genfeed.ai/portrait-thumb.webp',
          lastGeneratedAssetUrl: 'https://cdn.genfeed.ai/portrait.png',
        },
      },
      { id: 'plain', attributes: { lastAssistantPreview: 'All set.' } },
    ],
  });
  const { container } = render(<Threads />);
  expect(await screen.findByText('Padel reel')).toBeTruthy();
  expect(apiRequest).toHaveBeenCalledWith('token', 'agent/threads', {
    params: { brand: 'brand', kind: 'thread', limit: 50, status: 'active' },
  });
  expect(
    screen.getAllByRole('button').map((button) => button.textContent),
  ).toEqual([
    'GAssistant1 thread needs you',
    'New thread',
    'Padel reelNeeds you',
    'ClipsWorking',
    'Portrait',
    'Untitled threadAll set.',
  ]);
  expect(
    Array.from(container.querySelectorAll('img'), (image) =>
      image.getAttribute('src'),
    ),
  ).toEqual([
    'https://cdn.genfeed.ai/reel.webp',
    'https://cdn.genfeed.ai/portrait-thumb.webp',
  ]);
  fireEvent.click(screen.getByText('Padel reel'));
  expect(dismissTo).toHaveBeenCalledWith({
    pathname: '/agent',
    params: expect.objectContaining({ thread: 'reel', title: 'Padel reel' }),
  });
});

it('opens the Assistant, and says why when it cannot', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ data: [] })
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ data: { id: 'master' } });
  render(<Threads />);
  expect(await screen.findByText('Your threads show up here.')).toBeTruthy();
  fireEvent.click(screen.getByText('Assistant'));
  expect(await screen.findByText('Offline')).toBeTruthy();
  expect(dismissTo).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Assistant'));
  await waitFor(() =>
    expect(dismissTo).toHaveBeenCalledWith({
      pathname: '/agent',
      params: expect.objectContaining({ thread: 'master', title: 'Assistant' }),
    }),
  );
});

it('offers a retry when the threads cannot be loaded', async () => {
  vi.mocked(apiRequest)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ data: [] });
  render(<Threads />);
  fireEvent.click(await screen.findByRole('button'));
  expect(await screen.findByText('Your threads show up here.')).toBeTruthy();
});
