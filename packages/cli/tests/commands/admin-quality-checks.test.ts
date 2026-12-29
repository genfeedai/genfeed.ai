import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckFileCommand,
  createCheckScriptCommand,
} from '../../src/commands/admin/quality-checks';

const state = vi.hoisted(() => ({
  answer: false,
  asked: [] as string[],
  /** What the API would charge at most; nothing runs below it. */
  paidRuns: 0,
  printed: [] as unknown[],
  requests: [] as Array<{ body: Record<string, unknown>; path: string }>,
}));

vi.mock('@inquirer/prompts', () => ({
  confirm: async ({ message }: { message: string }) => {
    state.asked.push(message);
    return state.answer;
  },
}));

vi.mock('../../src/ui/theme', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/ui/theme')>()),
  print: (value?: unknown) => state.printed.push(value),
  printJson: (value: unknown) => state.printed.push(JSON.stringify(value)),
}));

/** Behaves like the API: the paid part runs only when its highest price is accepted. */
vi.mock('../../src/api/admin-client', () => ({
  adminRequest: async (
    _method: string,
    path: string,
    body: Record<string, unknown> & { acceptedCostUsd?: number }
  ) => {
    state.requests.push({ body, path });
    const isPaid = (body.acceptedCostUsd ?? 0) >= 0.1;
    if (isPaid) state.paidRuns += 1;
    const paid = {
      description: 'The speech is transcribed and compared with its script.',
      expectedCostUsd: 0.04,
      maximumCostUsd: 0.1,
      spentUsd: null,
      state: isPaid ? 'done' : 'not_started',
    };
    if (path.endsWith('/script'))
      return {
        failures: isPaid ? [{ code: 'off_topic', detail: 'It never names the mug.' }] : [],
        kind: 'script',
        paid,
        state: isPaid ? 'failed' : 'unavailable',
      };
    const isImage = body.ingredientId === 'image-1';
    return {
      checks: [{ code: 'decode', message: 'The file opens.', passed: true }],
      isBroken: false,
      kind: isImage ? 'image' : 'clip',
      paid: isImage ? null : paid,
      state: isImage || isPaid ? 'passed' : 'unavailable',
    };
  },
}));

const terminal = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
function setTerminal(isTTY: boolean) {
  process.stdin.isTTY = isTTY;
  process.stdout.isTTY = isTTY;
}
const output = () => state.printed.join('\n');
const checkFile = (...args: string[]) =>
  createCheckFileCommand().parseAsync(['org-1', ...args], { from: 'user' });

beforeEach(() => {
  Object.assign(state, { answer: false, asked: [], paidRuns: 0, printed: [], requests: [] });
  setTerminal(true);
});
afterEach(() => {
  process.stdin.isTTY = terminal.stdin;
  process.stdout.isTTY = terminal.stdout;
});

describe('admin check-file', () => {
  it('checks a file that costs nothing without asking', async () => {
    await checkFile('image-1', '--width', '1080', '--height', '1920');
    expect(state.requests).toEqual([
      {
        body: { ingredientId: 'image-1', requested: { height: 1920, width: 1080 } },
        path: '/admin/organizations/org-1/output-checks/file',
      },
    ]);
    expect(state.asked).toEqual([]);
    expect(output()).toContain('free');
  });

  it('shows the price, asks, and pays nothing after a no', async () => {
    await checkFile('video-1');
    expect(state.asked).toEqual(['Spend up to $0.10 on this check?']);
    expect(output()).toContain('$0.04 expected, $0.10 at most');
    expect(output()).toContain('nothing spent');
    expect(state.requests).toHaveLength(1);
    expect(state.paidRuns).toBe(0);
  });

  it('pays once after a yes', async () => {
    state.answer = true;
    await checkFile('video-1', '--clips', 'a', 'b');
    expect(state.paidRuns).toBe(1);
    expect(state.requests[1]?.body).toEqual({
      acceptedCostUsd: 0.1,
      clipIds: ['a', 'b'],
      ingredientId: 'video-1',
    });
  });

  it.each([
    ['without a terminal', false, []],
    ['with --json', true, ['--json']],
    ['with less than the highest price accepted', true, ['--accept-cost', '0.09']],
  ])('never asks and never pays %s', async (_name, isTTY, args) => {
    setTerminal(isTTY);
    state.answer = true;
    await checkFile('video-1', ...args);
    expect(state.asked).toEqual([]);
    expect(state.paidRuns).toBe(0);
    expect(output()).toMatch(/not_started|Nothing was spent/);
  });

  it('pays without asking when the price was accepted beforehand', async () => {
    setTerminal(false);
    await checkFile('video-1', '--accept-cost', '0.10');
    expect(state.asked).toEqual([]);
    expect(state.requests).toHaveLength(1);
    expect(state.paidRuns).toBe(1);
  });
});

describe('admin check-script', () => {
  it('sends the script file and asks before the paid part', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'check-script-')), 'script.txt');
    await writeFile(path, 'Our mug keeps tea hot.\n');
    state.answer = true;
    await createCheckScriptCommand().parseAsync(
      ['org-1', 'brand-1', '--topic', 'the mug', '--script-file', path, '--duration', '15'],
      { from: 'user' }
    );
    expect(state.requests[0]).toEqual({
      body: {
        brandId: 'brand-1',
        durationSeconds: 15,
        script: 'Our mug keeps tea hot.',
        topic: 'the mug',
      },
      path: '/admin/organizations/org-1/output-checks/script',
    });
    expect(state.asked).toHaveLength(1);
    expect(state.paidRuns).toBe(1);
    expect(output()).toContain('It never names the mug.');
  });
});
