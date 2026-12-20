import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';
import replyDrip from '../../../../../../messages/en/pages/replyDrip.json';
import ReplyDripPage from './reply-drip-page';

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ isReady: true, pageScope: 'brand' }),
}));

vi.mock('./use-reply-campaigns', () => ({
  useReplyCampaigns: () => ({
    busyCampaignId: null,
    campaigns: [],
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
