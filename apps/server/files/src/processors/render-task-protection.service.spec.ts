import {
  RENDER_PROTECTION_EXPIRES_IN_MINUTES,
  RENDER_PROTECTION_RENEW_MS,
  RenderTaskProtectionService,
} from '@files/processors/render-task-protection.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const AGENT_URI = 'http://169.254.170.2/api/task-1';

interface ProtectionRequest {
  ExpiresInMinutes?: number;
  ProtectionEnabled: boolean;
}

/**
 * The ECS agent's task protection endpoint and the service scheduler's
 * scale-in rule: a stop lands only on an unprotected task.
 */
function fakeEcs(refuse?: string) {
  const requests: ProtectionRequest[] = [];
  let isProtected = false;
  let isStopped = false;

  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(`${AGENT_URI}/task-protection/v1/state`);
    expect(init.method).toBe('PUT');
    const request = JSON.parse(String(init.body)) as ProtectionRequest;
    requests.push(request);
    if (refuse) {
      return Response.json(
        { failure: { Arn: 'task-1', Reason: refuse } },
        { status: 400 },
      );
    }
    isProtected = request.ProtectionEnabled;
    return Response.json({
      protection: { ProtectionEnabled: isProtected, TaskArn: 'task-1' },
    });
  });

  return {
    applyStop: () => {
      if (!isProtected) {
        isStopped = true;
      }
      return isStopped;
    },
    fetchMock,
    isStopped: () => isStopped,
    requests,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

describe('RenderTaskProtectionService', () => {
  const warn = vi.fn();
  const service = new RenderTaskProtectionService({
    warn,
  } as unknown as LoggerService);

  beforeEach(() => {
    vi.stubEnv('ECS_AGENT_URI', AGENT_URI);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    warn.mockReset();
  });

  it('keeps a render started after the last idle sample alive through the stop, then lets the idle task scale to zero', async () => {
    const ecs = fakeEcs();
    vi.stubGlobal('fetch', ecs.fetchMock);
    const render = deferred<string>();

    // Ten idle samples have passed; the stop is decided but not yet applied
    // when a new export arrives and the worker starts rendering it.
    const rendering = service.whileRendering(() => render.promise);
    await vi.waitFor(() => expect(ecs.requests).toHaveLength(1));

    // The delayed stop lands mid-render and spares the protected task.
    expect(ecs.applyStop()).toBe(false);

    render.resolve('/renders/export-1.mp4');
    await expect(rendering).resolves.toBe('/renders/export-1.mp4');

    // Idle again: protection is gone and the stop takes the task to zero.
    expect(ecs.requests).toEqual([
      {
        ExpiresInMinutes: RENDER_PROTECTION_EXPIRES_IN_MINUTES,
        ProtectionEnabled: true,
      },
      { ProtectionEnabled: false },
    ]);
    expect(ecs.applyStop()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('protects the task before the render begins', async () => {
    const ecs = fakeEcs();
    vi.stubGlobal('fetch', ecs.fetchMock);

    await service.whileRendering(async () => {
      expect(ecs.applyStop()).toBe(false);
    });

    expect(ecs.isStopped()).toBe(false);
  });

  it('renews protection while a long render runs, so it never lapses under the render', async () => {
    vi.useFakeTimers();
    const ecs = fakeEcs();
    vi.stubGlobal('fetch', ecs.fetchMock);
    const render = deferred<void>();

    const rendering = service.whileRendering(() => render.promise);
    await vi.advanceTimersByTimeAsync(RENDER_PROTECTION_RENEW_MS * 3);
    expect(
      ecs.requests.filter((request) => request.ProtectionEnabled),
    ).toHaveLength(4);
    expect(RENDER_PROTECTION_RENEW_MS).toBeLessThan(
      RENDER_PROTECTION_EXPIRES_IN_MINUTES * 60_000,
    );

    render.resolve();
    await rendering;
    await vi.advanceTimersByTimeAsync(RENDER_PROTECTION_RENEW_MS * 2);
    expect(ecs.requests.at(-1)).toEqual({ ProtectionEnabled: false });
    expect(ecs.requests).toHaveLength(5);
  });

  it('releases protection when the render fails, so a failed export does not pin the task', async () => {
    const ecs = fakeEcs();
    vi.stubGlobal('fetch', ecs.fetchMock);

    await expect(
      service.whileRendering(async () => {
        throw new Error('Chromium crashed');
      }),
    ).rejects.toThrow('Chromium crashed');

    expect(ecs.requests.at(-1)).toEqual({ ProtectionEnabled: false });
    expect(ecs.applyStop()).toBe(true);
  });

  it('still renders, and says why, when ECS refuses protection', async () => {
    const ecs = fakeEcs('TASK_NOT_VALID');
    vi.stubGlobal('fetch', ecs.fetchMock);

    await expect(
      service.whileRendering(async () => '/renders/export-1.mp4'),
    ).resolves.toBe('/renders/export-1.mp4');

    expect(warn).toHaveBeenCalledWith(
      'Could not protect the render task: TASK_NOT_VALID',
    );
    expect(warn).toHaveBeenCalledWith(
      'Could not release the render task: TASK_NOT_VALID',
    );
  });

  it('still renders when the agent cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );

    await expect(service.whileRendering(async () => 'done')).resolves.toBe(
      'done',
    );
    expect(warn).toHaveBeenCalledWith(
      'Could not protect the render task: fetch failed',
    );
  });

  it('renders without calling an agent off ECS', async () => {
    vi.stubEnv('ECS_AGENT_URI', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(service.whileRendering(async () => 'done')).resolves.toBe(
      'done',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
