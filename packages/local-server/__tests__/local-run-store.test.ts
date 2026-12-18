import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalRunStore } from '../src/local-run-store';

describe('LocalRunStore', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  });

  it('retains distinct draft segment boundaries while deduping replay', () => {
    const store = new LocalRunStore(':memory:');
    try {
      store.recordRunStart({
        threadId: 't',
        turnId: 'run',
        runtimeKey: 'local/codex-cli',
      });
      const draft = {
        toolName: 'post',
        kind: 'text' as const,
        textContent: 'Hook',
        threadSegments: ['Hook', 'A\nB'],
      };
      store.recordRunOutputs('run', 't', [
        draft,
        { ...draft, threadSegments: ['Hook', 'A', 'B'] },
        draft,
      ]);
      expect(store.listRunOutputs('run')).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  it('persists runs, dedupes outputs, records events, and filters queries', () => {
    const store = new LocalRunStore(':memory:');
    try {
      const started = store.recordRunStart({
        model: 'claude-sonnet',
        runtimeKey: 'local/claude-cli',
        startedAt: '2026-12-08T10:00:00.000Z',
        threadId: 'thread-1',
        turnId: 'turn-00000001',
        workspaceFolder: '/projects/launch',
      });

      expect(started.status).toBe('running');
      expect(started.runtimeKey).toBe('local/claude-cli');

      const insertedFirst = store.recordRunOutputs(
        'turn-00000001',
        'thread-1',
        [
          {
            assetId: 'asset-1',
            kind: 'image',
            title: 'Thumb v1',
            toolName: 'generate_image',
            url: 'https://cdn.example.com/thumb-1.png',
          },
        ],
      );
      expect(insertedFirst).toHaveLength(1);

      const insertedDuplicate = store.recordRunOutputs(
        'turn-00000001',
        'thread-1',
        [
          {
            assetId: 'asset-1',
            kind: 'image',
            title: 'Thumb v1',
            toolName: 'generate_image',
            url: 'https://cdn.example.com/thumb-1.png',
          },
        ],
      );
      expect(insertedDuplicate).toHaveLength(0);

      const finished = store.recordRunFinish({
        completedAt: '2026-12-08T10:01:00.000Z',
        sessionId: 'sess-123',
        status: 'completed',
        turnId: 'turn-00000001',
      });
      expect(finished?.status).toBe('completed');
      expect(finished?.sessionId).toBe('sess-123');

      expect(store.listRuns({ threadId: 'thread-1' })).toHaveLength(1);
      expect(store.listRuns({ status: 'completed' })).toHaveLength(1);
      expect(store.listRuns({ status: 'running' })).toHaveLength(0);
      expect(store.listRunOutputs('turn-00000001')).toEqual(insertedFirst);

      const events = store.listRunEvents('turn-00000001');
      expect(events.map((event) => event.kind)).toEqual([
        'run.started',
        'mcp.outputs_intercepted',
        'run.completed',
      ]);
    } finally {
      store.close();
    }
  });

  it('retires orphaned running turns when reopening a file-backed WAL database', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-local-store-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'studio.sqlite');

    const firstStore = new LocalRunStore(dbPath);
    firstStore.recordRunStart({
      runtimeKey: 'local/codex-cli',
      threadId: 'thread-crash',
      turnId: 'turn-orphaned',
    });
    const reader = new LocalRunStore(dbPath);
    try {
      expect(reader.getRun('turn-orphaned')?.status).toBe('running');
      expect(
        reader.listRunEvents('turn-orphaned').map((event) => event.kind),
      ).toEqual(['run.started']);
    } finally {
      reader.close();
    }
    firstStore.close();

    const reopened = new LocalRunStore(dbPath);
    try {
      expect(reopened.retireOrphanedRuns()).toBe(1);
      const run = reopened.getRun('turn-orphaned');
      expect(run?.status).toBe('failed');
      expect(run?.errorCode).toBe('process-interrupted');
      expect(run?.completedAt).not.toBeNull();
      expect(reopened.retireOrphanedRuns()).toBe(0);
      expect(reopened.listRunEvents('turn-orphaned')).toMatchObject([
        { kind: 'run.started' },
        {
          createdAt: run?.completedAt,
          kind: 'run.failed',
          payload: {
            errorCode: 'process-interrupted',
            errorMessage: run?.errorMessage,
          },
          threadId: 'thread-crash',
        },
      ]);
    } finally {
      reopened.close();
    }
  });
  it('does not carry a session id or model across a runtime change', () => {
    const store = new LocalRunStore(':memory:');
    try {
      store.upsertThreadBinding({
        activeModel: 'claude-sonnet',
        activeRuntimeKey: 'local/claude-cli',
        activeSessionId: 'claude-session-1',
        threadId: 'thread-switch',
      });
      // Same runtime without new values keeps the existing session and model.
      store.upsertThreadBinding({
        activeRuntimeKey: 'local/claude-cli',
        threadId: 'thread-switch',
      });
      expect(store.getThreadLineage('thread-switch')).toMatchObject({
        activeModel: 'claude-sonnet',
        activeRuntimeKey: 'local/claude-cli',
        activeSessionId: 'claude-session-1',
      });

      store.upsertThreadBinding({
        activeRuntimeKey: 'local/codex-cli',
        threadId: 'thread-switch',
      });
      expect(store.getThreadLineage('thread-switch')).toMatchObject({
        activeModel: null,
        activeSessionId: null,
      });
      store.upsertThreadBinding({
        threadId: 'thread-switch',
        activeModel: 'model',
        activeSessionId: 'sess',
      });
      store.upsertThreadBinding({
        threadId: 'thread-switch',
        activeModel: null,
        activeSessionId: null,
      });
      const switched = store.getThreadLineage('thread-switch');
      expect(switched.activeRuntimeKey).toBe('local/codex-cli');
      expect(switched.activeSessionId).toBeNull();
      expect(switched.activeModel).toBeNull();
    } finally {
      store.close();
    }
  });

  it('refuses to fork or delegate onto a thread id owned by another thread', () => {
    const store = new LocalRunStore(':memory:');
    try {
      store.upsertThreadBinding({
        activeRuntimeKey: 'local/claude-cli',
        threadId: 'victim',
      });
      store.upsertThreadBinding({
        activeRuntimeKey: 'local/claude-cli',
        parentThreadId: 'other-parent',
        threadId: 'owned-child',
      });

      expect(() =>
        store.forkThread({ childThreadId: 'victim', parentThreadId: 'p' }),
      ).toThrow(/already bound/);
      expect(() =>
        store.forkThread({ childThreadId: 'fresh-child', parentThreadId: 'p' }),
      ).not.toThrow();
      expect(() =>
        store.forkThread({
          childThreadId: 'owned-child',
          parentThreadId: 'p',
        }),
      ).toThrow(/already bound/);
      expect(() =>
        store.forkThread({ childThreadId: 'p', parentThreadId: 'p' }),
      ).toThrow();
      expect(() =>
        store.createDelegation({
          brief: 'b',
          childThreadId: 'owned-child',
          parentThreadId: 'p',
          role: 'social_copywriter',
          title: 't',
        }),
      ).toThrow(/already bound/);
      expect(() =>
        store.forkThread({ childThreadId: 'fresh-child', parentThreadId: 'p' }),
      ).toThrow(/already bound/);
      expect(store.getThreadLineage('owned-child').parentThreadId).toBe(
        'other-parent',
      );
    } finally {
      store.close();
    }
  });
});
