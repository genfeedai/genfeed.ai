import {
  CampaignSkipReason,
  CampaignTargetStatus,
  CampaignType,
} from '@genfeedai/contracts';
import type { CampaignTarget } from '@services/automation/outreach-campaigns.service';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import OutreachCampaignTargetsTable from '@/features/agents/campaigns/OutreachCampaignTargetsTable';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

const renderTarget = (
  campaignType: CampaignType,
  target: Partial<CampaignTarget>,
) =>
  render(
    <OutreachCampaignTargetsTable
      campaignType={campaignType}
      isRefreshing={false}
      targets={[
        { authorUsername: 'ann', id: 'target-1', ...target } as CampaignTarget,
      ]}
    />,
  );

describe.each([CampaignType.MANUAL, CampaignType.DM_OUTREACH])(
  'the targets of a %s sequence',
  (campaignType) => {
    it.each([
      [CampaignSkipReason.CONTENT_TOO_OLD, 'Post is older than 7 days'],
      [CampaignSkipReason.LOW_ENGAGEMENT, 'Low Engagement'],
    ])('say why one was skipped: %s', (skipReason, text) => {
      renderTarget(campaignType, {
        skipReason,
        status: CampaignTargetStatus.SKIPPED,
      });
      expect(screen.getByText(text)).toBeInTheDocument();
    });

    it('say why one failed', () => {
      renderTarget(campaignType, {
        errorMessage: 'Sending was interrupted.',
        status: CampaignTargetStatus.FAILED,
      });
      expect(screen.getByText('Sending was interrupted.')).toBeInTheDocument();
    });
  },
);
