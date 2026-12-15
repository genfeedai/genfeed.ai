/* @vitest-environment jsdom */

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import OrgCampaignPage from './page';
import '@testing-library/jest-dom/vitest';

vi.mock(
  '@/components/shell/workspace-frame-skeleton/WorkspacePagePending',
  () => ({
    default: () => <p>Loading organization app</p>,
  }),
);
vi.mock('./org-campaign-surface', () => ({
  default: () => new Promise(() => undefined),
}));

describe('OrgCampaignPage', () => {
  it('paints the page placeholder without waiting for the surface that reads the URL', () => {
    render(<OrgCampaignPage params={Promise.resolve({ orgSlug: 'acme' })} />);

    expect(screen.getByText('Loading organization app')).toBeInTheDocument();
  });
});
