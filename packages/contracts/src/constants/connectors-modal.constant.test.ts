import { describe, expect, it } from 'vitest';
import {
  CONNECT_ACCOUNT_DIALOG_PARAM,
  CONNECTORS_MODAL_SECTIONS,
  getConnectAccountLandingPath,
  getConnectorsLandingPath,
  isBrandOnlyConnectorsHref,
  isConnectorsModalSection,
} from './connectors-modal.constant';
import { APP_ROUTES } from './routes.constant';

describe('connectors modal constants', () => {
  it('lands on the agent route', () => {
    expect(getConnectorsLandingPath('agents')).toBe(
      `${APP_ROUTES.AGENT.ROOT}?connectors=agents`,
    );
  });

  it('lands every section on the agent conversation with the modal open on it', () => {
    expect(CONNECTORS_MODAL_SECTIONS.map(getConnectorsLandingPath)).toEqual([
      '/agent?connectors=socials',
      '/agent?connectors=agents',
      '/agent?connectors=providers',
      '/agent?connectors=api-keys',
      '/agent?connectors=webhooks',
    ]);
  });

  it('lands the Connect account dialog alone, without a Connectors section', () => {
    expect(getConnectAccountLandingPath()).toBe(
      `/agent?${CONNECT_ACCOUNT_DIALOG_PARAM}=1`,
    );
    expect(getConnectAccountLandingPath()).not.toContain('connectors=');
  });

  it('knows Socials is the one section that needs a brand scope', () => {
    expect(isBrandOnlyConnectorsHref(getConnectorsLandingPath('socials'))).toBe(
      true,
    );
    expect(isBrandOnlyConnectorsHref('/agent?connectors=socials#top')).toBe(
      true,
    );
    expect(isBrandOnlyConnectorsHref(getConnectorsLandingPath('agents'))).toBe(
      false,
    );
    expect(isBrandOnlyConnectorsHref('/agent')).toBe(false);
    expect(isBrandOnlyConnectorsHref('/settings/socials')).toBe(false);
  });

  it('accepts only known section ids', () => {
    expect(isConnectorsModalSection('api-keys')).toBe(true);
    expect(isConnectorsModalSection('billing')).toBe(false);
    expect(isConnectorsModalSection(null)).toBe(false);
  });
});
