import { describe, expect, it } from 'vitest';
import { CONNECTORS_MENU_ITEMS } from './connectors-menu-items.config';

describe('CONNECTORS_MENU_ITEMS', () => {
  it('lists Socials first, then Agents as one row and the other sections, with no group or divider', () => {
    expect(
      CONNECTORS_MENU_ITEMS.map((item) => [item.group, item.label, item.href]),
    ).toEqual([
      ['', 'Socials', '/connectors/socials'],
      ['', 'Agents', '/connectors/agents'],
      ['', 'Provider keys', '/connectors/providers'],
      ['', 'Genfeed API keys', '/connectors/api-keys'],
      ['', 'Webhooks', '/connectors/webhooks'],
    ]);
  });

  it('lights the Agents row for the bare Connectors address and for every agent', () => {
    const agents = CONNECTORS_MENU_ITEMS.find(
      (item) => item.label === 'Agents',
    );

    expect(agents?.matchPaths).toEqual(['/connectors', '/connectors/agents']);
    expect(agents?.matchSearchParams).toBeUndefined();
  });

  it('shows Socials at brand scope only, since a brand owns its accounts', () => {
    const socials = CONNECTORS_MENU_ITEMS.find(
      (item) => item.label === 'Socials',
    );

    expect(socials?.hrefScope).toBe('brand');
    expect(
      CONNECTORS_MENU_ITEMS.filter((item) => item.label !== 'Socials').every(
        (item) => item.hrefScope === undefined,
      ),
    ).toBe(true);
  });
});
