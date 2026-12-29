import { CampaignType } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import OutreachCampaignAddTargets from '@/features/agents/campaigns/OutreachCampaignAddTargets';
import '@testing-library/jest-dom/vitest';

describe('OutreachCampaignAddTargets', () => {
  it.each([
    [
      CampaignType.DM_OUTREACH,
      'Paste usernames (one per line)\n@johndoe\njanedoe\n@creator123',
    ],
    [
      CampaignType.MANUAL,
      'Paste X post URLs (one per line)\nhttps://x.com/user/status/123456789',
    ],
  ])('shows the %s example on separate lines', (campaignType, placeholder) => {
    render(
      <OutreachCampaignAddTargets
        campaignType={campaignType}
        isAddingUrls={false}
        onAddDmRecipients={vi.fn()}
        onAddUrls={vi.fn()}
        onUrlInputChange={vi.fn()}
        urlInput=""
      />,
    );

    expect(screen.getByRole('textbox')).toHaveAttribute(
      'placeholder',
      placeholder,
    );
  });
});
