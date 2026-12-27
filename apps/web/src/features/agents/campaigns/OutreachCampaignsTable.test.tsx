import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import {
  CampaignPlatform,
  CampaignStatus,
  CampaignType,
} from '@genfeedai/contracts';
import type { OutreachCampaign } from '@services/automation/outreach-campaigns.service';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import OutreachCampaignsTable from '@/features/agents/campaigns/OutreachCampaignsTable';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));

const campaign = {
  campaignType: CampaignType.DM_OUTREACH,
  id: 'camp-1',
  label: 'Launch DMs',
  platform: CampaignPlatform.TWITTER,
  status: CampaignStatus.ACTIVE,
  totalFailed: 1,
  totalSkipped: 2,
  totalSuccessful: 3,
  totalTargets: 10,
} as OutreachCampaign;

function renderTable(status: CampaignStatus = campaign.status) {
  return render(
    <ContextSidebarProvider>
      <OutreachCampaignsTable
        campaigns={[{ ...campaign, status }]}
        isLoading={false}
        onComplete={vi.fn()}
        onDelete={vi.fn()}
        onPause={vi.fn()}
        onStart={vi.fn()}
      />
      <ContextSidebarOutlet testId="rail" />
    </ContextSidebarProvider>,
  );
}

describe('OutreachCampaignsTable', () => {
  it('keeps the completed badge without offering a start or pause action', () => {
    renderTable(CampaignStatus.COMPLETED);
    expect(screen.getByText(CampaignStatus.COMPLETED)).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /^(Completed|Start|Pause)$/ }),
    ).toBeNull();
    expect(screen.getByRole('link', { name: 'Configure' })).toBeInTheDocument();
  });

  it('links the sequence name to its page', () => {
    renderTable();

    expect(
      screen.getByRole('link', { name: 'Open Launch DMs' }),
    ).toHaveAttribute('href', '/acme/brand/messages/outreach/camp-1');
  });

  it('opens the configure action as a link to the sequence page', () => {
    renderTable();

    expect(screen.getByRole('link', { name: 'Configure' })).toHaveAttribute(
      'href',
      '/acme/brand/messages/outreach/camp-1',
    );
  });

  it('opens the sequence summary in the sidebar on row click', () => {
    renderTable();

    fireEvent.click(screen.getByText('10 total'));

    const rail = within(screen.getByTestId('rail'));
    expect(rail.getByText('Replied')).toBeInTheDocument();
    expect(rail.getByRole('link', { name: 'Open' })).toHaveAttribute(
      'href',
      '/acme/brand/messages/outreach/camp-1',
    );
  });
});
