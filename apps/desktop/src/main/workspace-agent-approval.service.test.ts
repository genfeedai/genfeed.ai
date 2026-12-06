import { describe, expect, it } from 'bun:test';
import type { DesktopKeyValueStore } from './store.service';
import { DesktopWorkspaceAgentApprovalService } from './workspace-agent-approval.service';

function createStore(): DesktopKeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    deleteValue: async (key) => {
      values.delete(key);
    },
    getValue: async (key) => values.get(key) ?? null,
    getValueSync: (key) => values.get(key) ?? null,
    setValue: async (key, value) => {
      values.set(key, value);
    },
    setValueSync: (key, value) => {
      values.set(key, value);
    },
    values,
  };
}

describe('DesktopWorkspaceAgentApprovalService', () => {
  it('asks the first time, remembers a yes, and does not ask again', async () => {
    const asked: string[] = [];
    const service = new DesktopWorkspaceAgentApprovalService(
      createStore(),
      async (folder) => {
        asked.push(folder);
        return true;
      },
    );

    expect(await service.confirm('/Users/me/launch')).toBe(true);
    expect(await service.confirm('/Users/me/launch')).toBe(true);
    expect(asked).toEqual(['/Users/me/launch']);
  });

  it('keeps both folders when two confirmations overlap', async () => {
    const releases: Array<() => void> = [];
    let bothAsked: () => void = () => undefined;
    const waitForBoth = new Promise<void>((resolve) => {
      bothAsked = resolve;
    });
    const store = createStore();
    const service = new DesktopWorkspaceAgentApprovalService(
      store,
      () =>
        new Promise<boolean>((resolve) => {
          releases.push(() => resolve(true));
          if (releases.length === 2) {
            bothAsked();
          }
        }),
    );

    const first = service.confirm('/Users/me/a');
    const second = service.confirm('/Users/me/b');
    await waitForBoth;
    for (const release of releases) {
      release();
    }
    await Promise.all([first, second]);

    expect(await service.list()).toEqual(['/Users/me/a', '/Users/me/b']);
  });

  it('asks again for another folder', async () => {
    const asked: string[] = [];
    const service = new DesktopWorkspaceAgentApprovalService(
      createStore(),
      async (folder) => {
        asked.push(folder);
        return true;
      },
    );

    await service.confirm('/Users/me/a');
    await service.confirm('/Users/me/b');

    expect(asked).toEqual(['/Users/me/a', '/Users/me/b']);
  });

  it('does not remember a no', async () => {
    let answer = false;
    const store = createStore();
    const service = new DesktopWorkspaceAgentApprovalService(
      store,
      async () => answer,
    );

    expect(await service.confirm('/Users/me/a')).toBe(false);
    expect(await service.list()).toEqual([]);

    answer = true;
    expect(await service.confirm('/Users/me/a')).toBe(true);
  });

  it('forgets a revoked folder and survives a damaged store', async () => {
    const store = createStore();
    const service = new DesktopWorkspaceAgentApprovalService(
      store,
      async () => true,
    );
    await service.confirm('/Users/me/a');
    await service.revoke('/Users/me/a');
    expect(await service.list()).toEqual([]);

    store.values.set('workspaceAgentFolders', '{not json');
    expect(await service.list()).toEqual([]);
  });
});
