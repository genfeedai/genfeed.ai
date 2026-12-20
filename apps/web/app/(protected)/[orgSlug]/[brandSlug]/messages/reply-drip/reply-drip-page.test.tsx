import '@testing-library/jest-dom/vitest';
import { formatPlatformLabel } from '@genfeedai/contracts';
import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';
import replyDripDe from '../../../../../../messages/de/pages/replyDrip.json';
import replyDrip from '../../../../../../messages/en/pages/replyDrip.json';
import ReplyDripPage from './reply-drip-page';

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ isReady: true, pageScope: 'brand' }),
}));

vi.mock('./use-reply-campaigns', () => ({
  useReplyCampaigns: () => ({
    busyCampaignId: null,
    campaigns: [
      {
        failedCount: 0,
        id: 'campaign-1',
        maxPerDay: 50,
        maxPerHour: 10,
        minDelaySeconds: 60,
        name: 'Launch replies',
        nextRunAt: '2026-12-24T12:00:00.000Z',
        progressPercent: 0,
        sentCount: 0,
        skippedCount: 0,
        status: 'running',
        totalRecipients: 4,
      },
    ],
    createCampaign: vi.fn(),
    enrollableConversations: [{ id: 'conversation-1', platform: 'twitter' }],
    error: null,
    isCreating: false,
    isLoading: false,
    refresh: vi.fn(),
    transitionCampaign: vi.fn(),
  }),
}));

it('labels every field of the new reply drip form', () => {
  render(
    <NextIntlClientProvider locale="en" messages={{ pages: { replyDrip } }}>
      <ReplyDripPage />
    </NextIntlClientProvider>,
  );

  expect(
    screen.getByRole('textbox', { name: replyDrip.replyBody }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('combobox', { name: replyDrip.platform }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('combobox', { name: replyDrip.messageType }),
  ).toBeInTheDocument();
});

it('shows a drip in the language of the app', () => {
  render(
    <NextIntlClientProvider
      locale="de"
      messages={{ pages: { replyDrip: replyDripDe } }}
      timeZone="UTC"
    >
      <ReplyDripPage />
    </NextIntlClientProvider>,
  );

  const campaign = within(screen.getByTestId('reply-campaign-campaign-1'));
  expect(campaign.getByText('Läuft')).toBeInTheDocument();
  expect(campaign.getByRole('button', { name: 'Pausieren' })).toBeVisible();
  expect(campaign.getByRole('button', { name: 'Abbrechen' })).toBeVisible();
  expect(campaign.getByText(/24\.12\.2026/)).toBeInTheDocument();
});

it('names the platform instead of its stored value', () => {
  render(
    <NextIntlClientProvider locale="en" messages={{ pages: { replyDrip } }}>
      <ReplyDripPage />
    </NextIntlClientProvider>,
  );

  expect(
    screen.getByRole('combobox', { name: replyDrip.platform }),
  ).toHaveTextContent(formatPlatformLabel('twitter') ?? '');
  expect(screen.getByTestId('reply-campaign-roster')).not.toHaveTextContent(
    'twitter',
  );
});
