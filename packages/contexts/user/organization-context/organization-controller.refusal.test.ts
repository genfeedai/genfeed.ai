import {
  ORGANIZATION_CONTEXT_HEADER,
  ORGANIZATION_CONTEXT_MISMATCH_MESSAGE,
  ROUTED_ORGANIZATION_STORAGE_KEY,
} from '@genfeedai/contracts/constants';
import {
  reportRequestOrganizationRefusal,
  requestOrganizationGate,
  setProvisionalRequestOrganization,
  setRequestOrganizationId,
  subscribeToRequestOrganizationRefusals,
} from '@genfeedai/services/core/interceptor.service';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrganizationController,
  type OrganizationReconciliationInputs,
} from './organization-controller';
import type { MembershipService } from './organization-membership-reads';

const ORGANIZATIONS = [
  { id: 'org-a', slug: 'a' },
  { id: 'org-b', slug: 'b' },
];

const unsubscribers: Array<() => void> = [];

/** One tab on organization A, over the real request gate and a fake session. */
function openTab() {
  const session = { activeId: 'org-a', activations: 0 };
  const broadcasts: string[] = [];
  const navigations: string[] = [];
  let onActivated: (() => void) | undefined;
  const service: MembershipService = {
    getMyOrganizations: async () =>
      ORGANIZATIONS.map((organization) => ({
        ...organization,
        brand: null,
        isActive: organization.id === session.activeId,
        label: organization.id,
      })),
    switchOrganization: async (organizationId) => {
      session.activeId = organizationId;
      session.activations += 1;
      onActivated?.();
    },
  };
  const controller = new OrganizationController({
    broadcastChange: () => {
      broadcasts.push(session.activeId);
    },
    clearTenantCaches: async () => undefined,
    navigate: (href) => {
      navigations.push(href);
    },
    reportMismatch: () => undefined,
    setProvisionalOrganization: setProvisionalRequestOrganization,
    setRequestOrganizationId,
    wipeDeviceStores: async () => undefined,
  });
  unsubscribers.push(
    subscribeToRequestOrganizationRefusals((organizationId) => {
      controller.handleRequestOrganizationRefused(organizationId);
    }),
  );
  const getMembershipService = async () => service;
  const open = (slug: string): void => {
    const inputs: OrganizationReconciliationInputs = {
      bypass: false,
      getMembershipService,
      isLoaded: true,
      isSignedIn: true,
      provisional: null,
      routeSlug: slug,
      sessionKey: 'user-1:session',
    };
    controller.setLatest({
      createHref: (target) => `/${target}/~/overview`,
      getMembershipService,
      routeSlug: slug,
    });
    controller.restart(inputs);
  };
  return {
    broadcasts,
    controller,
    navigations,
    onActivate: (listener: () => void) => {
      onActivated = listener;
    },
    open,
    session,
  };
}

/** What a client does with the API's answer to a request it sent. */
function refuse(organizationId: string): void {
  reportRequestOrganizationRefusal(403, ORGANIZATION_CONTEXT_MISMATCH_MESSAGE, {
    [ORGANIZATION_CONTEXT_HEADER]: organizationId,
  });
}

async function expectMatched(
  controller: OrganizationController,
  organizationId: string,
): Promise<void> {
  await vi.waitFor(() => {
    expect(controller.getState().status).toBe('matched');
    expect(controller.getState().confirmedOrganizationId).toBe(organizationId);
  });
}

afterEach(() => {
  for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
  setRequestOrganizationId(null);
});

describe('OrganizationController after the API refuses its organization', () => {
  it('follows a session that moved without a message, and never moves it back', async () => {
    const tab = openTab();
    tab.open('a');
    await expectMatched(tab.controller, 'org-a');

    tab.session.activeId = 'org-b';
    refuse('org-a');

    expect(requestOrganizationGate.getConfirmedOrganizationId()).toBeNull();
    await vi.waitFor(() => expect(tab.navigations).toHaveLength(1));
    expect(tab.navigations[0]).toMatch(/^\/b\//);

    tab.open('b');
    await expectMatched(tab.controller, 'org-b');
    expect(requestOrganizationGate.getConfirmedOrganizationId()).toBe('org-b');
    expect(tab.session.activations).toBe(0);
  });

  it('follows once for a burst of refusals', async () => {
    const tab = openTab();
    tab.open('a');
    await expectMatched(tab.controller, 'org-a');

    tab.session.activeId = 'org-b';
    for (let request = 0; request < 10; request += 1) refuse('org-a');

    await vi.waitFor(() => expect(tab.navigations).toHaveLength(1));
    expect(tab.controller.getState().status).toBe('switching');
  });

  it('ignores a late refusal for an organization it already left', async () => {
    const tab = openTab();
    tab.session.activeId = 'org-b';
    tab.open('b');
    await expectMatched(tab.controller, 'org-b');

    refuse('org-a');

    expect(tab.controller.getState().status).toBe('matched');
  });

  it('ends in the failed state when the refusals do not stop', async () => {
    const tab = openTab();
    tab.open('a');
    for (let recovery = 0; recovery < 3; recovery += 1) {
      await expectMatched(tab.controller, 'org-a');
      refuse('org-a');
    }
    await expectMatched(tab.controller, 'org-a');

    refuse('org-a');

    expect(tab.controller.getState().status).toBe('failed');
    expect(requestOrganizationGate.getConfirmedOrganizationId()).toBeNull();

    tab.controller.retry();
    await expectMatched(tab.controller, 'org-a');
  });
});

describe('OrganizationController telling the other tabs', () => {
  const anotherTabChanged = {
    key: ROUTED_ORGANIZATION_STORAGE_KEY,
    newValue: 'changed',
  };

  it('tells them when the route activation is overtaken', async () => {
    const tab = openTab();
    tab.session.activeId = 'org-b';
    tab.onActivate(() => tab.controller.handleStorageChange(anotherTabChanged));

    tab.open('a');

    await expectMatched(tab.controller, 'org-a');
    expect(tab.session.activations).toBe(1);
    expect(tab.broadcasts).toEqual(['org-a']);
  });

  it('tells them when an explicit switch is overtaken', async () => {
    const tab = openTab();
    tab.open('a');
    await expectMatched(tab.controller, 'org-a');
    tab.onActivate(() => tab.controller.handleStorageChange(anotherTabChanged));

    await tab.controller.switchOrganization('org-b');

    await vi.waitFor(() => expect(tab.navigations).toHaveLength(1));
    expect(tab.broadcasts).toEqual(['org-b']);
  });
});
