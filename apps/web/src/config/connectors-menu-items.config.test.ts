import { CONNECTORS_MODAL_SECTIONS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { CONNECTORS_MENU_ITEMS } from './connectors-menu-items.config';

describe('CONNECTORS_MENU_ITEMS', () => {
  it('lists Socials first, then Agents as one row and the other sections, with no group or divider', () => {
    expect(
      CONNECTORS_MENU_ITEMS.map((item) => [
        item.group,
        item.label,
        item.section,
      ]),
    ).toEqual([
      ['', 'Socials', 'socials'],
      ['', 'Agent connections', 'agents'],
      ['', 'Integrations', 'providers'],
      ['', 'API keys', 'api-keys'],
      ['', 'Webhooks', 'webhooks'],
    ]);
  });

  it('has one row for every section of the modal and none that links to a page', () => {
    expect(CONNECTORS_MENU_ITEMS.map((item) => item.section)).toEqual([
      ...CONNECTORS_MODAL_SECTIONS,
    ]);
    expect(CONNECTORS_MENU_ITEMS.every((item) => item.href === undefined)).toBe(
      true,
    );
  });

  it('shows Socials at brand scope only, since a brand owns its accounts', () => {
    const socials = CONNECTORS_MENU_ITEMS.find(
      (item) => item.section === 'socials',
    );

    expect(socials?.hrefScope).toBe('brand');
    expect(
      CONNECTORS_MENU_ITEMS.filter((item) => item.section !== 'socials').every(
        (item) => item.hrefScope === undefined,
      ),
    ).toBe(true);
  });
});
