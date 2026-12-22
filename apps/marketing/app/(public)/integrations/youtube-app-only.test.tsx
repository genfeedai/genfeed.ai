import { SIGN_UP_LABEL } from '@data/app-links';
import { getIntegrationBySlug, INTEGRATION_CTA } from '@data/integrations.data';
import { IS_YOUTUBE_APP_ONLY } from '@genfeedai/contracts';
import IntegrationContent from '@public/integrations/[slug]/integration-content';
import IntegrationsContent from '@public/integrations/integrations-content';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

function renderIntegration(slug: string): void {
  const integration = getIntegrationBySlug(slug);
  if (!integration) throw new Error(`Missing integration: ${slug}`);
  render(<IntegrationContent integration={integration} />);
}

describe.runIf(IS_YOUTUBE_APP_ONLY)('YouTube on the integration pages', () => {
  it('asks a YouTube visitor to sign up, not to connect an agent', () => {
    renderIntegration('youtube');

    expect(screen.getAllByRole('link', { name: SIGN_UP_LABEL })).toHaveLength(
      2,
    );
    expect(screen.queryByRole('heading', { name: INTEGRATION_CTA })).toBeNull();
  });

  it('still offers an agent on the other channels', () => {
    renderIntegration('tiktok');

    expect(screen.queryByRole('link', { name: SIGN_UP_LABEL })).toBeNull();
    expect(
      screen.getByRole('heading', { name: INTEGRATION_CTA }),
    ).toBeInTheDocument();
  });

  it('says on the overview that YouTube is not an agent channel', () => {
    render(<IntegrationsContent />);

    expect(
      screen.getByText(/YouTube is available only in the Genfeed app/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your agent, every channel')).toBeNull();
  });
});
