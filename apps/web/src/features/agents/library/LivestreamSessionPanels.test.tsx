import type { LivestreamDeliveryRecord } from '@models/automation/livestream-session.model';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import LivestreamSessionPanels from './LivestreamSessionPanels';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const deliveries: LivestreamDeliveryRecord[] = [
  {
    createdAt: '09:41',
    id: 'd1',
    message: 'Replied to 3 live comments.',
    platform: 'youtube',
    status: 'sent',
    type: 'context_aware_question',
  },
  {
    id: 'd2',
    message: 'Rate limited by the provider.',
    platform: 'twitch',
    status: 'failed',
    type: 'context_aware_question',
  },
];

describe('LivestreamSessionPanels', () => {
  it('lists each delivery with its platform and state', () => {
    render(
      <LivestreamSessionPanels recentDeliveries={deliveries} session={null} />,
    );

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('YouTube')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Sent')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Twitch')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Failed')).toBeInTheDocument();
    expect(within(rows[1]).getByText('just now')).toBeInTheDocument();
  });

  it('says so when nothing was delivered', () => {
    render(<LivestreamSessionPanels recentDeliveries={[]} session={null} />);

    expect(screen.getByText('No delivery events yet.')).toBeInTheDocument();
    expect(screen.getByText('No active topic')).toBeInTheDocument();
  });
});
