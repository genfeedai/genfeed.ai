import { describe, expect, it } from 'bun:test';
import path from 'node:path';
import { resolveStudioDatabasePath } from './studio-storage-path.util';

const USER_DATA = path.join(path.sep, 'profile', 'userData');

describe('resolveStudioDatabasePath', () => {
  it('is stable for the same server and account', () => {
    const params = {
      serverId: 'server-a',
      userDataPath: USER_DATA,
      userId: 'user-1',
    };
    expect(resolveStudioDatabasePath(params)).toBe(
      resolveStudioDatabasePath({ ...params }),
    );
  });

  it('gives each account its own database', () => {
    const first = resolveStudioDatabasePath({
      serverId: 'server-a',
      userDataPath: USER_DATA,
      userId: 'user-1',
    });
    const second = resolveStudioDatabasePath({
      serverId: 'server-a',
      userDataPath: USER_DATA,
      userId: 'user-2',
    });
    expect(first).not.toBe(second);
  });

  it('gives each server its own database for the same account', () => {
    const first = resolveStudioDatabasePath({
      serverId: 'https://api.genfeed.ai',
      userDataPath: USER_DATA,
      userId: 'user-1',
    });
    const second = resolveStudioDatabasePath({
      serverId: 'http://localhost:3010',
      userDataPath: USER_DATA,
      userId: 'user-1',
    });
    expect(first).not.toBe(second);
  });

  it('keeps signed-out sessions apart from signed-in ones', () => {
    const anonymous = resolveStudioDatabasePath({
      serverId: 'server-a',
      userDataPath: USER_DATA,
      userId: null,
    });
    expect(anonymous).toBe(
      resolveStudioDatabasePath({
        serverId: 'server-a',
        userDataPath: USER_DATA,
        userId: '  ',
      }),
    );
    expect(anonymous).not.toBe(
      resolveStudioDatabasePath({
        serverId: 'server-a',
        userDataPath: USER_DATA,
        userId: 'user-1',
      }),
    );
  });

  it('never lets ids introduce path traversal outside the control-plane folder', () => {
    const resolved = resolveStudioDatabasePath({
      serverId: '../../etc',
      userDataPath: USER_DATA,
      userId: '../../../passwd',
    });
    const root = path.join(USER_DATA, 'local-control-plane');
    expect(resolved.startsWith(`${root}${path.sep}`)).toBe(true);
    expect(path.relative(root, resolved).split(path.sep)).toHaveLength(3);
    expect(path.basename(resolved)).toBe('studio.sqlite');
  });
});
