import { describe, expect, it } from 'vitest';
import { CONNECTORS_MENU_ITEMS } from './connectors-menu-items.config';

describe('CONNECTORS_MENU_ITEMS', () => {
  it('lists Agents as one row, then the other sections, with no group or divider', () => {
    expect(
      CONNECTORS_MENU_ITEMS.map((item) => [item.group, item.label, item.href]),
    ).toEqual([
      ['', 'Agents', '/connectors/agents'],
      ['', 'Provider keys', '/connectors/providers'],
      ['', 'Genfeed API keys', '/connectors/api-keys'],
      ['', 'Webhooks', '/connectors/webhooks'],
    ]);
  });

  it('lights the Agents row for the bare Connectors address and for every agent', () => {
    const agents = CONNECTORS_MENU_ITEMS[0];

    expect(agents?.matchPaths).toEqual(['/connectors', '/connectors/agents']);
    expect(agents?.matchSearchParams).toBeUndefined();
  });
});
