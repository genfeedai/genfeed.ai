import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import GuestFeedback from './content';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://example.test/v1' },
}));
afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = '';
});

it('sends only the scoped token and a note without session credentials', async () => {
  const token = 'b3Jn.' + 'a'.repeat(64);
  window.location.hash = token;
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ description: 'A saved draft' }))
    .mockResolvedValueOnce(Response.json({ submitted: true }));
  vi.stubGlobal('fetch', fetch);
  render(<GuestFeedback />);
  await userEvent.click(screen.getByText('open'));
  await screen.findByText('A saved draft');
  await userEvent.type(screen.getByRole('textbox'), 'A suggestion');
  await userEvent.click(screen.getByText('submit'));
  await screen.findByText('thanks');
  expect(
    fetch.mock.calls.map(([url, options]) => [
      url,
      options.credentials,
      JSON.parse(options.body),
    ]),
  ).toEqual([
    ['https://example.test/v1/public/draft-feedback/read', 'omit', { token }],
    [
      'https://example.test/v1/public/draft-feedback/submit',
      'omit',
      { token, feedback: 'A suggestion' },
    ],
  ]);
  expect(screen.queryByText('A saved draft')).toBeNull();
});
it('shows no draft or feedback controls after a rejected token', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
  );
  render(<GuestFeedback />);
  await userEvent.click(screen.getByText('open'));
  await screen.findByRole('alert');
  expect(screen.queryByRole('textbox')).toBeNull();
});
