import '@testing-library/jest-dom/vitest';
import { formatPlatformLabel } from '@genfeedai/contracts';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';
import replyDripDe from '../../../../../../messages/de/pages/replyDrip.json';
import replyDrip from '../../../../../../messages/en/pages/replyDrip.json';
import ReplyDripPage from './reply-drip-page';

const mocks = vi.hoisted(() => ({
  openConfirm: vi.fn(),
  create: vi.fn(),
  preview: { count: 500, total: 620, audienceToken: 'first' },
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: mocks.openConfirm }) }),
);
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
    createCampaign: mocks.create,
    audience: mocks.preview,
    choice: { platform: 'instagram', messageType: 'reply', brandId: 'brand' },
    totals: { totalDocs: 1, totalPages: 1 },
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
  ).toHaveTextContent(formatPlatformLabel('instagram') ?? '');
  expect(screen.getByTestId('reply-campaign-roster')).not.toHaveTextContent(
    'instagram',
  );
});

it('confirms the capped audience, freezes the reviewed token and retains the draft on failure', async () => {
  render(
    <NextIntlClientProvider locale="en" messages={{ pages: { replyDrip } }}>
      <ReplyDripPage />
    </NextIntlClientProvider>,
  );
  expect(screen.getByTestId('reply-campaign-roster')).toHaveTextContent(
    '500 of 620',
  );
  const name = screen.getByRole('textbox', { name: replyDrip.name });
  fireEvent.change(name, { target: { value: 'Launch' } });
  fireEvent.change(screen.getByRole('textbox', { name: replyDrip.replyBody }), {
    target: { value: 'Hello' },
  });
  const button = screen.getByRole('button', { name: replyDrip.createDrip });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(mocks.openConfirm.mock.calls).toHaveLength(1);
  const dialog = mocks.openConfirm.mock.calls[0][0];
  expect(dialog.message).toContain('500 of 620');
  expect(mocks.create).not.toHaveBeenCalled();
  mocks.create.mockResolvedValue(false);
  await act(() => dialog.onConfirm());
  const submitted = mocks.create.mock.calls[0][0];
  expect(submitted).toMatchObject({
    audienceToken: 'first',
    platform: 'instagram',
    bodyTemplate: 'Hello',
  });
  expect(submitted).not.toHaveProperty('conversationIds');
  expect(name).toHaveValue('Launch');
  fireEvent.click(button);
  await act(() => mocks.openConfirm.mock.calls[1][0].onConfirm());
  expect(mocks.create.mock.calls[1][0].requestId).toBe(submitted.requestId);
});

it.each([0, 500])(
  'shows the single count at %i and blocks an empty audience',
  (count) => {
    const previous = mocks.preview;
    mocks.preview = { count, total: count, audienceToken: 'single' };
    try {
      render(
        <NextIntlClientProvider locale="en" messages={{ pages: { replyDrip } }}>
          <ReplyDripPage />
        </NextIntlClientProvider>,
      );
      expect(screen.getByTestId('reply-campaign-roster')).toHaveTextContent(
        `${count} eligible Instagram conversations`,
      );
      expect(screen.getByTestId('reply-campaign-roster')).not.toHaveTextContent(
        ' of ',
      );
      fireEvent.change(screen.getByRole('textbox', { name: replyDrip.name }), {
        target: { value: 'Launch' },
      });
      fireEvent.change(
        screen.getByRole('textbox', { name: replyDrip.replyBody }),
        { target: { value: 'Hello' } },
      );
      const button = screen.getByRole('button', { name: replyDrip.createDrip });
      if (count === 0) expect(button).toBeDisabled();
      else expect(button).toBeEnabled();
    } finally {
      mocks.preview = previous;
    }
  },
);
