import { describe, expect, it } from 'bun:test';
import type { AgentPermissionDecision } from '@genfeedai/contracts/constants/agent-device.constant';
import type { IAgentPermissionRequestInput } from '@genfeedai/contracts/interfaces/ai/agent-device.interface';
import {
  AcpPermissionBroker,
  type AcpPermissionPrompt,
} from './acp/acp-permission-broker';
import {
  DesktopRemotePermissions,
  type DesktopRemotePermissionsOptions,
  toRemotePermissionRequest,
} from './desktop-remote-permissions';

const PROMPT: AcpPermissionPrompt = {
  canAllowOnce: true,
  command: 'bun test',
  kind: 'execute',
  redactSecrets: (value) => value.replace(/gf_\w+/g, '[redacted]'),
  requestId: 'perm_1',
  threadId: 'thread-1',
  title: 'Run the tests',
  turnId: 'turn-1',
  workspaceRoot: '/Users/ana/work/menu',
};
const describeCommand = (command: string | null, over = {}) =>
  toRemotePermissionRequest({ ...PROMPT, command, ...over }, '/Users/ana');

function connect(
  over: Partial<DesktopRemotePermissionsOptions> = {},
  permissionTimeoutMs = 0,
) {
  const server = {
    closed: [] as string[],
    credential: 'c1' as string | null,
    isDown: false,
    opened: [] as IAgentPermissionRequestInput[],
  };
  const call = () => {
    if (server.isDown) throw new Error('Out of reach');
  };
  const broker: AcpPermissionBroker = new AcpPermissionBroker({
    onOpened: (prompt) => permissions.opened(prompt),
    onSettled: (requestId) => permissions.settled(requestId),
    permissionTimeoutMs,
  });
  const permissions: DesktopRemotePermissions = new DesktopRemotePermissions({
    askHere: async () => null,
    cloud: {
      closePermissionRequest: async (_credential, requestId) => {
        call();
        server.closed.push(requestId);
      },
      openPermissionRequest: async (_credential, input) => {
        call();
        server.opened.push(input);
      },
    },
    getCredential: () => server.credential,
    log: () => undefined,
    respond: (response) => broker.respond(response),
    ...over,
  });
  let requestId = '';
  const ask = (command = 'bun test') =>
    broker.requestPermission({
      emitRequest: (event) => {
        requestId = event.requestId;
      },
      permissionParams: {
        options: [
          { kind: 'allow_once', name: 'Allow once', optionId: 'allow' },
          { kind: 'reject_once', name: 'Deny', optionId: 'deny' },
        ],
        toolCall: {
          kind: 'execute',
          rawInput: { command },
          title: 'Run the tests',
        },
      } as never,
      redactSecrets: PROMPT.redactSecrets,
      threadId: 'thread-1',
      turnId: 'turn-1',
      workspaceRoot: null,
    });
  const answer = (decision: AgentPermissionDecision, turnId = 'turn-1') =>
    permissions.answer([{ decision, requestId, turnId }]);
  return { answer, ask, broker, id: () => requestId, permissions, server };
}

const selected = (optionId: string) => ({
  outcome: { optionId, outcome: 'selected' as const },
});

describe('toRemotePermissionRequest', () => {
  it('shortens the own folders and stays allowable', () => {
    expect(
      describeCommand('cp /Users/ana/work/menu/a.txt /Users/ana/Desktop/'),
    ).toMatchObject({
      command: 'cp a.txt ~/Desktop/',
      isAllowableRemotely: true,
    });
    expect(describeCommand(null)).toMatchObject({
      command: null,
      isAllowableRemotely: true,
    });
  });

  it.each([
    ['a removed secret', 'deploy --key gf_live123'],
    ['somebody else’s home folder', 'cat /Users/bob/notes.txt'],
    ['a folder name inside a longer path', 'rm /backup/Users/ana/work/menu/a'],
    ['a hidden character', 'echo safe \u202e; rm -rf x'],
    ['a carriage return', 'rm -rf x\recho safe'],
    ['a text that is cut', `echo ${'a'.repeat(2_000)}`],
  ])('leaves %s to the computer', (_case, command) => {
    const request = describeCommand(command);

    expect(request.isAllowableRemotely).toBe(false);
    expect(request.command?.length).toBeLessThanOrEqual(2_000);
    expect(request.command).not.toContain('gf_live123');
    expect(request.command).not.toContain('bob');
  });

  it('leaves a call without "allow once" to the computer', () => {
    expect(
      describeCommand('bun test', { canAllowOnce: false }).isAllowableRemotely,
    ).toBe(false);
  });
});

describe('DesktopRemotePermissions', () => {
  it.each([
    ['allow-once', 'allow'],
    ['deny', 'deny'],
  ] as const)(
    'gives the answer "%s" to the waiting call once',
    async (decision, optionId) => {
      const { answer, ask, id, permissions, server } = connect();
      const waiting = ask();
      await permissions.send();
      expect(server.opened.map(({ requestId }) => requestId)).toEqual([id()]);

      await answer(decision, 'another-turn');
      await answer(decision);
      await answer(decision === 'deny' ? 'allow-once' : 'deny');
      expect(await waiting).toEqual(selected(optionId));
      await permissions.send();
      expect(server.closed).toContain(id());
    },
  );

  it('allows the one call and no later one', async () => {
    const { answer, ask, permissions, server } = connect();
    const first = ask();
    await answer('allow-once');
    await first;
    void ask();
    await permissions.send();

    expect(server.opened.length).toBeGreaterThan(0);
    expect(server.opened.at(-1)?.requestId).not.toBe(server.closed[0]);
  });

  it('closes a stale remote request after the access check reports its prompt expired', async () => {
    const { permissions, server } = connect({
      respond: async () => 'expired',
    });
    await permissions.answer([
      { decision: 'deny', requestId: 'stale', turnId: 'turn-1' },
    ]);
    await permissions.send();
    expect(server.closed).toEqual(['stale']);
  });

  it('keeps waiting when a permission check could not reach the server', async () => {
    const { ask, answer, permissions, server, broker } = connect({
      respond: async () => 'expired',
    });
    const pending = ask();
    await permissions.send();
    await answer('allow-once');
    await permissions.send();
    expect(server.closed).toEqual([]);
    broker.cancelTurnPermissions('turn-1');
    await pending;
  });

  it('closes a request that ended at the computer', async () => {
    const { ask, broker, id, permissions, server } = connect({}, 5);
    expect(
      await (async () => {
        const waiting = ask();
        await permissions.send();
        return waiting;
      })(),
    ).toEqual(selected('deny'));
    await permissions.send();
    expect(server.closed).toEqual([id()]);

    void ask();
    await permissions.send();
    broker.cancelTurnPermissions('turn-1');
    await permissions.send();
    expect(server.closed).toEqual([server.closed[0], id()]);
  });

  it('sends nothing while remote control is off, then what still waits', async () => {
    const { ask, permissions, server } = connect();
    server.credential = null;
    void ask();
    await permissions.send();
    expect(server.opened).toEqual([]);

    server.credential = 'c1';
    server.isDown = true;
    await permissions.send();
    server.isDown = false;
    await permissions.send();
    await permissions.send();
    expect(server.opened).toHaveLength(1);
  });

  it('asks at the computer until somebody answers', async () => {
    const questions: Array<{ command: string | null; signal: AbortSignal }> =
      [];
    const { answer, ask, id, permissions } = connect({
      askHere: ({ command }, signal) => {
        questions.push({ command, signal });
        return new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve(null));
        });
      },
    });
    const waiting = ask('deploy gf_live123');
    const asked = permissions.askHere(id());
    expect(questions[0].command).toBe('deploy [redacted]');
    expect(questions[0].signal.aborted).toBe(false);

    await answer('deny');
    await asked;
    expect(questions[0].signal.aborted).toBe(true);
    expect(await waiting).toEqual(selected('deny'));
  });

  it('takes the answer given at the computer', async () => {
    const { ask, id, permissions } = connect({
      askHere: async () => 'allow-once',
    });
    const waiting = ask();
    await permissions.askHere(id());

    expect(await waiting).toEqual(selected('allow'));
  });
});
