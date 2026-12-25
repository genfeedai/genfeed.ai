import { afterEach, describe, expect, it } from 'bun:test';
import type {
  IAgentPermissionAnswer,
  IAgentRemoteMessage,
} from '@genfeedai/contracts/interfaces/ai/agent-device.interface';
import type { DesktopCliAgentTurnQuestions } from './cli-agent-runtime.service';
import {
  type DesktopRemoteControlOptions,
  DesktopRemoteControlService,
} from './desktop-remote-control.service';
import type { DesktopKeyValueStore } from './store.service';

const MESSAGE: IAgentRemoteMessage = {
  message: 'Plan Monday',
  model: 'opus',
  runtimeKey: 'local/claude-cli',
  threadId: 'thread-1',
  turnId: 'turn-1',
};

function createStore(): DesktopKeyValueStore {
  const values = new Map<string, string>();
  return {
    deleteValue: async (key) => void values.delete(key),
    getValue: async (key) => values.get(key) ?? null,
    getValueSync: (key) => values.get(key) ?? null,
    setValue: async (key, value) => void values.set(key, value),
    setValueSync: (key, value) => void values.set(key, value),
  };
}

function createServer() {
  return {
    credentials: 0,
    accepted: true,
    isOn: false,
    answers: [] as IAgentPermissionAnswer[],
    messages: [] as IAgentRemoteMessage[],
    refused: [] as string[],
    expiresInMs: 15 * 60_000,
  };
}

const open: DesktopRemoteControlService[] = [];

function createComputer(overrides: Partial<DesktopRemoteControlOptions> = {}) {
  const server = createServer();
  const turns: Array<{
    questions: DesktopCliAgentTurnQuestions;
    request: Record<string, unknown>;
  }> = [];
  const states: boolean[] = [];
  const answered: string[] = [];
  const service = new DesktopRemoteControlService({
    askPermissionHere: async () => null,
    checkInMs: 1,
    cloud: {
      closePermissionRequest: async () => undefined,
      openPermissionRequest: async () => undefined,
      checkInDevice: async (credential) => {
        if (!server.isOn || credential !== `c${server.credentials}`) {
          return { isAccepted: false, messages: [] };
        }
        return {
          isAccepted: server.accepted,
          messages: server.messages.splice(0),
          permissionAnswers: server.answers.splice(0),
        };
      },
      openRemoteControl: async ({ isTurningOn }) => {
        if (isTurningOn) server.isOn = true;
        if (!server.isOn) return { isOn: false };
        server.credentials += 1;
        return {
          credential: `c${server.credentials}`,
          deviceId: 'device-1',
          expiresAt: new Date(Date.now() + server.expiresInMs).toISOString(),
          isOn: true,
        };
      },
      refuseRemoteMessage: async (_threadId, turnId) => {
        server.refused.push(turnId);
      },
      turnOffRemoteControl: async () => {
        server.isOn = false;
      },
    },
    confirmTurnOn: async () => true,
    getAccount: () => 'cloud:user-1',
    getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
    listApprovedFolders: async () => ['/work/menu'],
    log: () => undefined,
    onDeviceRemoved: async () => undefined,
    onStateChanged: ({ isOn }) => states.push(isOn),
    respondPermission: (response) => {
      answered.push(response.decision);
      return 'allowed-once';
    },
    startTurn: async (request, questions) => {
      turns.push({ questions, request: request as Record<string, unknown> });
      return { threadId: MESSAGE.threadId, turnId: MESSAGE.turnId };
    },
    store: createStore(),
    ...overrides,
  });
  open.push(service);
  return { answered, server, service, states, turns };
}

async function until(isTrue: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!isTrue()) {
    if (Date.now() > deadline) throw new Error('It never happened');
    await Bun.sleep(1);
  }
}

describe('DesktopRemoteControlService', () => {
  afterEach(() => {
    for (const service of open.splice(0)) service.dispose();
  });

  it('stays off when the question at the computer is declined', async () => {
    const { server, service } = createComputer({
      confirmTurnOn: async () => false,
    });

    expect(await service.setOn(true)).toEqual({ isOn: false });
    expect(server.isOn).toBe(false);
  });

  it('runs a message in the folder last used for its conversation', async () => {
    const { server, service, turns } = createComputer();
    await service.rememberFolder('thread-1', '/work/menu');
    await service.setOn(true);
    server.messages.push(MESSAGE);
    await until(() => turns.length === 1);

    expect(turns[0].request).toEqual({
      model: 'opus',
      prompt: 'Plan Monday',
      runtimeKey: 'local/claude-cli',
      threadId: 'thread-1',
      turnId: 'turn-1',
      workspaceFolder: '/work/menu',
    });
  });

  it('discards messages and answers from a rejected check-in', async () => {
    const { answered, server, service, turns } = createComputer();
    server.accepted = false;
    server.messages.push(MESSAGE);
    server.answers.push({
      decision: 'allow-once',
      requestId: 'perm_1',
      turnId: 'turn-1',
    });
    await service.setOn(true);
    await until(() => server.credentials > 1);
    expect(answered).toEqual([]);
    expect(turns).toEqual([]);
  });

  it('brings an answer from elsewhere to the waiting call', async () => {
    const { answered, server, service } = createComputer();
    await service.setOn(true);
    server.answers.push({
      decision: 'allow-once',
      requestId: 'perm_1',
      turnId: 'turn-1',
    });

    await until(() => answered.length === 1);
    expect(answered).toEqual(['allow-once']);
  });

  it('never gains a permission at the computer from elsewhere', async () => {
    const { server, service, turns } = createComputer();
    await service.setOn(true);
    server.messages.push(MESSAGE);
    await until(() => turns.length === 1);
    const { confirmContinueHere, confirmWorkspaceFolder } = turns[0].questions;

    expect(await confirmContinueHere?.()).toBe(false);
    expect(await confirmWorkspaceFolder?.('/work/menu')).toBe(true);
    expect(await confirmWorkspaceFolder?.('/work/other')).toBe(false);
  });

  it('gives back a message whose turn does not start', async () => {
    const { server, service } = createComputer({
      startTurn: async () => {
        throw new Error('Claude Code is not installed');
      },
    });
    await service.setOn(true);
    server.messages.push(MESSAGE);
    await until(() => server.refused.length === 1);

    expect(server.refused).toEqual(['turn-1']);
  });

  it('turns itself off when another client turned it off', async () => {
    const { server, service, states } = createComputer();
    await service.setOn(true);
    server.isOn = false;
    await until(() => states.length === 1);

    expect(states).toEqual([false]);
    expect(await service.getState()).toEqual({ isOn: false });
    // A new start of the app must not bring it back.
    server.isOn = true;
    server.messages.push(MESSAGE);
    await service.sync();
    await Bun.sleep(10);
    expect(server.messages).toHaveLength(1);
  });

  it('gets a new credential before the last one runs out', async () => {
    const { server, service, turns } = createComputer();
    server.expiresInMs = 1_000;
    await service.setOn(true);
    await until(() => server.credentials > 2);
    server.messages.push(MESSAGE);
    await until(() => turns.length === 1);
  });

  it('collects nothing after it is turned off or the account changes', async () => {
    let account = 'cloud:user-1';
    const { server, service, turns } = createComputer({
      getAccount: () => account,
    });
    await service.setOn(true);
    account = 'cloud:user-2';
    await service.sync();
    expect(await service.getState()).toEqual({ isOn: false });
    server.messages.push(MESSAGE);
    await Bun.sleep(10);
    expect(turns).toHaveLength(0);

    account = 'cloud:user-1';
    await service.turnOff();
    expect(server.isOn).toBe(false);
    await Bun.sleep(10);
    expect(turns).toHaveLength(0);
  });
});
