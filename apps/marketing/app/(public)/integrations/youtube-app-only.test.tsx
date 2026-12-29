import { getAppSignUpUrl, SIGN_UP_LABEL } from '@data/app-links';
import { getIntegrationBySlug, INTEGRATION_CTA } from '@data/integrations.data';
import { IS_YOUTUBE_APP_ONLY } from '@genfeedai/contracts';
import IntegrationContent from '@public/integrations/[slug]/integration-content';
import IntegrationsContent from '@public/integrations/integrations-content';
import { fireEvent, render, screen } from '@testing-library/react';
import { AGENT_CONNECT_EVENT } from '@web-components/buttons/connect-agent/connect-agent.event';
import { describe, expect, it, vi } from 'vitest';

function renderIntegration(slug: string): void {
  const integration = getIntegrationBySlug(slug);
  if (!integration) throw new Error(`Missing integration: ${slug}`);
  render(<IntegrationContent integration={integration} />);
}

describe.runIf(IS_YOUTUBE_APP_ONLY)('YouTube on the integration pages', () => {
  it('asks a YouTube visitor to sign up, not to connect an agent', () => {
    renderIntegration('youtube');

    const signUpLinks = screen.getAllByRole('link', { name: SIGN_UP_LABEL });
    expect(signUpLinks).toHaveLength(2);
    for (const link of signUpLinks) {
      expect(link).toHaveAttribute('href', getAppSignUpUrl());
    }
    expect(screen.queryByRole('heading', { name: INTEGRATION_CTA })).toBeNull();
  });

  it('opens the connect dialog on the other channels', () => {
    const onConnect = vi.fn();
    window.addEventListener(AGENT_CONNECT_EVENT, onConnect);
    renderIntegration('tiktok');

    expect(screen.queryByRole('link', { name: SIGN_UP_LABEL })).toBeNull();
    expect(
      screen.getByRole('heading', { name: INTEGRATION_CTA }),
    ).toBeInTheDocument();
    for (const button of screen.getAllByRole('button', {
      name: INTEGRATION_CTA,
    })) {
      fireEvent.click(button);
    }
    expect(onConnect).toHaveBeenCalledTimes(2);
    window.removeEventListener(AGENT_CONNECT_EVENT, onConnect);
  });

  it('says on the overview that YouTube is not an agent channel', () => {
    render(<IntegrationsContent />);

    expect(
      screen.getByText(/YouTube is available only in the Genfeed app/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your agent, every channel')).toBeNull();
  });
});
