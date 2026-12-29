import { API_KEY_PERMISSION_GROUPS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import settings from './en/pages/settings.json';

const { groups, levels, resources } = settings.apiKeys.permissions;

describe('API key permission catalog', () => {
  it('names every permission group the editor renders', () => {
    const missing = API_KEY_PERMISSION_GROUPS.map((group) => group.id).filter(
      (id) => !(id in groups),
    );

    expect(missing).toEqual([]);
  });

  it('names every permission resource the editor renders', () => {
    const missing = API_KEY_PERMISSION_GROUPS.flatMap((group) =>
      group.resources.map((resource) => resource.id),
    ).filter((id) => !(id in resources));

    expect(missing).toEqual([]);
  });

  it('names every level a resource offers', () => {
    const missing = API_KEY_PERMISSION_GROUPS.flatMap((group) =>
      group.resources.flatMap((resource) => resource.levels),
    ).filter((level) => !(level in levels));

    expect(missing).toEqual([]);
  });
});
