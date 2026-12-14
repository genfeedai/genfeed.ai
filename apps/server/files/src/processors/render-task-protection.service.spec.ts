import {
  RENDER_PROTECTION_EXPIRES_IN_MINUTES,
  RENDER_PROTECTION_RENEW_MS,
  RenderTaskProtectionService,
  RenderTaskStoppingError,
} from '@files/processors/render-task-protection.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const AGENT_URI = 'http://169.254.170.2/api/task-1';
const METADATA_URI = 'http://169.254.170.2/v4/container-1';

interface ProtectionRequest {
  ExpiresInMinutes?: number;
  ProtectionEnabled: boolean;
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

/**
 * The ECS agent's task protection and metadata endpoints, and the service
 * scheduler's scale-in rule: a stop lands only on an unprotected task, and a
 * task chosen to stop shows DesiredStatus STOPPED.
 */
function fakeEcs(
  options: { refuse?: string; refuseWhenStopping?: boolean } = {},
) {
  const requests: ProtectionRequest[] = [];
  const applied: boolean[] = [];
  let isProtected = false;
  let isStopping = false;
  let held: Promise<void> | undefined;

  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${METADATA_URI}/task`) {
      return Response.json({
        DesiredStatus: isStopping ? 'STOPPED' : 'RUNNING',
        KnownStatus: 'RUNNING',
      });
    }
    expect(url).toBe(`${AGENT_URI}/task-protection/v1/state`);
    expect(init?.method).toBe('PUT');
    const request = JSON.parse(String(init?.body)) as ProtectionRequest;
    requests.push(request);
    const hold = held;
    held = undefined;
    await hold;
    const reason =
      options.refuse ??
      (options.refuseWhenStopping && isStopping && request.ProtectionEnabled
        ? 'TASK_NOT_VALID'
        : undefined);
    if (reason) {
      return Response.json(
        { failure: { Arn: 'task-1', Reason: reason } },
        { status: 400 },
      );
    }
    // The state takes effect when the agent answers, not when it is asked.
    isProtected = request.ProtectionEnabled;
    applied.push(isProtected);
    return Response.json({
      protection: { ProtectionEnabled: isProtected, TaskArn: 'task-1' },
    });
  });

  return {
    applied,
    applyStop: () => {
      if (!isProtected) {
        isStopping = true;
      }
      return isStopping;
    },
    fetchMock,
    /** The next protection request answers only once the returned callback runs. */
    holdNextRequest: () => {
      const gate = deferred<void>();
      held = gate.promise;
      return () => gate.resolve();
    },
    isProtected: () => isProtected,
    isStopped: () => isStopping,
    requests,
  };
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
    const ecs = fakeEcs({ refuse: 'TASK_NOT_VALID' });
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

  it('waits for a renewal in flight before releasing, so a late renewal cannot pin the idle task', async () => {
    vi.useFakeTimers();
    const ecs = fakeEcs();
    vi.stubGlobal('fetch', ecs.fetchMock);
    const render = deferred<string>();

    const rendering = service.whileRendering(() => render.promise);
    await vi.advanceTimersByTimeAsync(0);
    const answerRenewal = ecs.holdNextRequest();
    await vi.advanceTimersByTimeAsync(RENDER_PROTECTION_RENEW_MS);
    expect(ecs.requests).toHaveLength(2);

    // The render ends while the renewal is still waiting on the agent.
    render.resolve('/renders/export-1.mp4');
    await vi.advanceTimersByTimeAsync(0);
    expect(ecs.requests).toHaveLength(2);

    answerRenewal();
    await expect(rendering).resolves.toBe('/renders/export-1.mp4');

    expect(ecs.applied).toEqual([true, true, false]);
    expect(ecs.isProtected()).toBe(false);
    expect(ecs.applyStop()).toBe(true);
    await vi.advanceTimersByTimeAsync(RENDER_PROTECTION_RENEW_MS * 2);
    expect(ecs.requests).toHaveLength(3);
  });

  it.each([
    ['accepts the late protection', {}],
    ['refuses the late protection', { refuseWhenStopping: true }],
  ])(
    'does not start a render on a task ECS chose to stop before protection, when ECS %s',
    async (_case, options) => {
      vi.stubEnv('ECS_CONTAINER_METADATA_URI_V4', METADATA_URI);
      const ecs = fakeEcs(options);
      vi.stubGlobal('fetch', ecs.fetchMock);
      const render = vi.fn(async () => '/renders/export-1.mp4');

      // BullMQ already handed this task the job when the stop is decided.
      expect(ecs.applyStop()).toBe(true);

      await expect(service.whileRendering(render)).rejects.toBeInstanceOf(
        RenderTaskStoppingError,
      );

      expect(render).not.toHaveBeenCalled();
      expect(ecs.requests.at(-1)).toEqual({ ProtectionEnabled: false });
      expect(ecs.isProtected()).toBe(false);
    },
  );

  it('renders on a running task when protection wins the race with the stop', async () => {
    vi.stubEnv('ECS_CONTAINER_METADATA_URI_V4', METADATA_URI);
    const ecs = fakeEcs();
    vi.stubGlobal('fetch', ecs.fetchMock);

    await expect(
      service.whileRendering(async () => {
        expect(ecs.applyStop()).toBe(false);
        return '/renders/export-1.mp4';
      }),
    ).resolves.toBe('/renders/export-1.mp4');
    expect(warn).not.toHaveBeenCalled();
  });

  it('still renders when the task status cannot be read', async () => {
    vi.stubEnv('ECS_CONTAINER_METADATA_URI_V4', METADATA_URI);
    const ecs = fakeEcs();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === `${METADATA_URI}/task`) {
          throw new TypeError('fetch failed');
        }
        return ecs.fetchMock(url, init);
      }),
    );

    await expect(service.whileRendering(async () => 'done')).resolves.toBe(
      'done',
    );
    expect(warn).toHaveBeenCalledWith(
      'Could not read the render task status: fetch failed',
    );
    expect(ecs.applied).toEqual([true, false]);
  });

  it('renders without calling an agent off ECS', async () => {
    vi.stubEnv('ECS_AGENT_URI', '');
    vi.stubEnv('ECS_CONTAINER_METADATA_URI_V4', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(service.whileRendering(async () => 'done')).resolves.toBe(
      'done',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
