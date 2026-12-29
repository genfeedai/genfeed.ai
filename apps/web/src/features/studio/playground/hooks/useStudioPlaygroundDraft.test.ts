import type { IStudioGenerateDraft } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { useCallback, useMemo, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioGenerateDraftPayload } from '@/features/studio/playground/types';
import {
  createStudioPlaygroundDraftOutbox,
  STUDIO_PLAYGROUND_DRAFT_OUTBOX_STORAGE_PREFIX,
  type StudioPlaygroundDraftOutbox,
} from '@/features/studio/playground/utils/studio-playground-draft-outbox';
import {
  STUDIO_PLAYGROUND_DRAFT_SAVE_DELAY_MS,
  type UseStudioGenerateDraftParams,
  useStudioPlaygroundDraft,
} from './useStudioPlaygroundDraft';

type StoredDraft = Pick<IStudioGenerateDraft, 'droppedReferenceIds'> &
  StudioGenerateDraftPayload;

interface SavedDraft {
  brandId: string;
  /** Sent so that it outlives the page. */
  isKeepalive: boolean;
  prompt: string;
}

const world = vi.hoisted(() => ({
  outbox: { current: null as StudioPlaygroundDraftOutbox | null },
  server: null as unknown as DraftsServer,
  userId: 'user-1' as string | null,
  warnings: [] as string[],
}));

/** Keeps one draft per brand, as the API does for the signed-in member. */
class DraftsServer {
  readonly drafts = new Map<string, StoredDraft>();
  /** Every save that was stored, oldest first. */
  readonly saved: SavedDraft[] = [];
  /** What the next reads or saves run into; `null` when they go through. */
  readFailure: Error | null = null;
  saveFailure: Error | null = null;
  private gate: Promise<void> | null = null;

  /** Reads and saves started from now on wait until the returned call. */
  hold(): () => void {
    let release: () => void = () => undefined;
    this.gate = new Promise((resolve) => {
      release = resolve;
    });
    return () => {
      this.gate = null;
      release();
    };
  }

  store(brandId: string, prompt: string, droppedReferenceIds: string[] = []) {
    this.drafts.set(brandId, { ...buildPayload(prompt), droppedReferenceIds });
  }

  getCurrent = async (
    brandId: string,
  ): Promise<IStudioGenerateDraft | null> => {
    if (this.readFailure) throw this.readFailure;
    const draft = this.drafts.get(brandId);
    await this.gate;
    return draft
      ? {
          ...draft,
          brandId,
          createdAt: '2026-09-28T10:00:00.000Z',
          id: `draft-${brandId}`,
          isDeleted: false,
          organizationId: 'org-1',
          updatedAt: '2026-09-28T10:00:00.000Z',
          userId: 'user-1',
        }
      : null;
  };

  saveCurrent = async (
    brandId: string,
    payload: StudioGenerateDraftPayload,
    { isKeepalive = false }: { isKeepalive?: boolean } = {},
  ): Promise<void> => {
    if (this.saveFailure) throw this.saveFailure;
    await this.gate;
    this.drafts.set(brandId, { ...payload, droppedReferenceIds: [] });
    this.saved.push({ brandId, isKeepalive, prompt: payload.prompt });
  };

  prompts(): string[] {
    return this.saved.map(({ prompt }) => prompt);
  }
}

// The outbox is module state; every test gets its own so none leaks.
vi.mock(
  '@/features/studio/playground/utils/studio-playground-draft-outbox',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/studio/playground/utils/studio-playground-draft-outbox')
      >();
    return {
      ...actual,
      get studioPlaygroundDraftOutbox() {
        return world.outbox.current;
      },
    };
  },
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => useCallback(async () => world.server, []),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: world.userId }),
}));

vi.mock('@services/content/studio-generate-drafts.service', () => ({
  StudioGenerateDraftsService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      warning: (message: string) => world.warnings.push(message),
    }),
  },
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { count: number }) =>
    values ? `${key}: ${values.count}` : key,
}));

function buildPayload(prompt: string): StudioGenerateDraftPayload {
  return {
    attachments: [],
    knowledgeSelection: {},
    prompt,
    references: [],
    settingsByType: { image: { outputs: 1 } },
    type: 'image',
  };
}

interface ComposerProps
  extends Partial<
    Pick<
      UseStudioGenerateDraftParams,
      'brandId' | 'isAutosaveEnabled' | 'isRestoreBlocked'
    >
  > {
  initialPrompt?: string;
}

/** A composer with a prompt field, saving and restoring through the hook. */
function useComposer({
  brandId = 'brand-1',
  initialPrompt = '',
  isAutosaveEnabled = true,
  isRestoreBlocked = false,
}: ComposerProps) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const payload = useMemo(() => buildPayload(prompt), [prompt]);
  const onRestore = useCallback(async (draft: IStudioGenerateDraft) => {
    setPrompt(draft.prompt);
    return 0;
  }, []);
  const { isLoaded, saveStatus } = useStudioPlaygroundDraft({
    brandId,
    canRestore: true,
    isAutosaveEnabled,
    isRestoreBlocked,
    onRestore,
    payload,
  });
  return { isLoaded, prompt, saveStatus, setPrompt };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Long enough for an autosave to be sent. */
const QUIET_PERIOD = STUDIO_PLAYGROUND_DRAFT_SAVE_DELAY_MS + 200;
/** Long enough for a failed read or save to have been tried again. */
const RETRY_PERIOD = 4_000;

async function openComposer(props: ComposerProps = {}) {
  const view = renderHook(useComposer, { initialProps: props });
  await wait(0);
  return {
    ...view,
    composer: () => view.result.current,
    type: (prompt: string) => act(() => view.result.current.setPrompt(prompt)),
  };
}

/** A draft the previous page of this browser never got to send. */
function leaveUnsentDraft(ownerId: string, prompt: string) {
  window.localStorage.setItem(
    `${STUDIO_PLAYGROUND_DRAFT_OUTBOX_STORAGE_PREFIX}:brand-1`,
    JSON.stringify({ ownerId, payload: buildPayload(prompt) }),
  );
}

describe('useStudioPlaygroundDraft', () => {
  let server: DraftsServer;

  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    server = new DraftsServer();
    world.server = server;
    world.userId = 'user-1';
    world.warnings = [];
    world.outbox.current = createStudioPlaygroundDraftOutbox();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves what was typed under the brand open in this tab', async () => {
    server.store('brand-2', 'other brand');
    const { composer, type } = await openComposer();
    expect(composer()).toMatchObject({ isLoaded: true, prompt: '' });

    type('A');
    await wait(QUIET_PERIOD);

    expect(server.saved).toEqual([
      { brandId: 'brand-1', isKeepalive: false, prompt: 'A' },
    ]);
    expect(server.drafts.get('brand-2')?.prompt).toBe('other brand');
  });

  it('waits for a pause in typing before saving', async () => {
    const { type } = await openComposer();

    type('A');
    await wait(STUDIO_PLAYGROUND_DRAFT_SAVE_DELAY_MS - 100);
    type('AB');
    await wait(STUDIO_PLAYGROUND_DRAFT_SAVE_DELAY_MS - 100);
    expect(server.prompts()).toEqual([]);

    await wait(QUIET_PERIOD);
    expect(server.prompts()).toEqual(['AB']);
  });

  it('keeps typing done before the saved draft arrives, and saves it', async () => {
    server.store('brand-1', 'older draft');
    const release = server.hold();
    const { composer, type } = await openComposer();

    type('typed now');
    release();
    await wait(0);
    await wait(QUIET_PERIOD);

    expect(composer().prompt).toBe('typed now');
    expect(server.prompts()).toEqual(['typed now']);
  });

  it('saves an Agent handoff that kept the saved draft from restoring', async () => {
    server.store('brand-1', 'older draft');
    const { composer } = await openComposer({
      initialPrompt: 'From the Agent',
      isRestoreBlocked: true,
    });
    await wait(QUIET_PERIOD);

    expect(composer().prompt).toBe('From the Agent');
    expect(server.prompts()).toEqual(['From the Agent']);
  });

  it('restores the saved draft and does not write it straight back', async () => {
    server.store('brand-1', 'saved');
    const { composer } = await openComposer();
    expect(composer().prompt).toBe('saved');

    await wait(QUIET_PERIOD);

    expect(server.saved).toEqual([]);
    expect(world.warnings).toEqual([]);
  });

  it('says how many references the restored draft lost', async () => {
    server.store('brand-1', 'saved', ['ref-1', 'ref-2']);

    await openComposer();

    expect(world.warnings).toEqual(['draft.referencesDropped: 2']);
  });

  it('does not create a draft for an untouched, empty composer', async () => {
    await openComposer();
    await wait(QUIET_PERIOD);

    expect(server.drafts.size).toBe(0);
  });

  it('saves again when the composer returns to the stored draft mid-save', async () => {
    server.store('brand-1', 'A');
    const { type } = await openComposer();
    const release = server.hold();
    type('B');
    await wait(QUIET_PERIOD);

    // Back to what the server held before B, while B is still in flight.
    type('A');
    await wait(QUIET_PERIOD);
    release();
    await wait(QUIET_PERIOD);

    expect(server.prompts()).toEqual(['B', 'A']);
  });

  it('saves the last keystrokes when the workspace closes', async () => {
    const { type, unmount } = await openComposer();

    type('unsaved');
    unmount();
    await wait(0);

    expect(server.saved).toEqual([
      { brandId: 'brand-1', isKeepalive: true, prompt: 'unsaved' },
    ]);
  });

  it('saves the last keystrokes when the page goes away', async () => {
    const { type } = await openComposer();

    type('unsaved');
    window.dispatchEvent(new Event('pagehide'));
    await wait(0);

    expect(server.saved).toEqual([
      { brandId: 'brand-1', isKeepalive: true, prompt: 'unsaved' },
    ]);
  });

  it('saves edits typed during an in-flight save when the workspace closes', async () => {
    const { type, unmount } = await openComposer();
    const release = server.hold();
    type('A');
    await wait(QUIET_PERIOD);

    type('B');
    unmount();
    release();
    await wait(QUIET_PERIOD);

    expect(server.saved).toEqual([
      { brandId: 'brand-1', isKeepalive: false, prompt: 'A' },
      { brandId: 'brand-1', isKeepalive: true, prompt: 'B' },
    ]);
  });

  it('keeps typing done while a failed load is retried', async () => {
    server.store('brand-1', 'older draft');
    server.readFailure = new Error('offline');
    const { composer, type } = await openComposer();
    server.readFailure = null;

    type('typed');
    await wait(RETRY_PERIOD);
    await wait(QUIET_PERIOD);

    expect(composer().prompt).toBe('typed');
    expect(server.prompts()).toEqual(['typed']);
  });

  it('never saves over the stored draft until it has loaded', async () => {
    server.store('brand-1', 'older draft');
    server.readFailure = new Error('offline');
    const { composer, type } = await openComposer();

    type('typed');
    await wait(RETRY_PERIOD);

    expect(composer().isLoaded).toBe(false);
    expect(server.drafts.get('brand-1')?.prompt).toBe('older draft');
  });

  it('sends and restores a draft the previous page never got to send', async () => {
    server.store('brand-1', 'older draft');
    leaveUnsentDraft('user-1', 'unsent B');

    const { composer } = await openComposer();
    await wait(QUIET_PERIOD);

    expect(composer().prompt).toBe('unsent B');
    expect(server.prompts()).toEqual(['unsent B']);
  });

  it('never restores the older draft while an unsent one cannot be sent', async () => {
    world.outbox.current = createStudioPlaygroundDraftOutbox({
      idleTimeoutMs: 100,
      retryBaseMs: 100,
      retryMaxMs: 100,
    });
    server.store('brand-1', 'older draft');
    server.saveFailure = new Error('offline');
    leaveUnsentDraft('user-1', 'recoverable draft');

    const { composer } = await openComposer();
    await wait(1_000);
    expect(composer()).toMatchObject({ isLoaded: false, prompt: '' });
    expect(world.outbox.current.readUnsent('brand-1', 'user-1')?.prompt).toBe(
      'recoverable draft',
    );

    server.saveFailure = null;
    await wait(RETRY_PERIOD);
    expect(composer()).toMatchObject({
      isLoaded: true,
      prompt: 'recoverable draft',
    });
    expect(world.outbox.current.readUnsent('brand-1', 'user-1')).toBeNull();
  });

  it("never sends another user's unsent draft", async () => {
    leaveUnsentDraft('user-2', 'not mine');

    const { composer } = await openComposer();
    await wait(RETRY_PERIOD);

    expect(composer().prompt).toBe('');
    expect(server.drafts.size).toBe(0);
  });

  it('waits for a save still being retried before reading the draft back', async () => {
    // No storage: this isolates the wait on a retrying in-memory write.
    world.outbox.current = createStudioPlaygroundDraftOutbox({
      getStorage: () => null,
      retryBaseMs: 300,
    });
    server.store('brand-1', 'older draft');
    server.saveFailure = new Error('offline');
    world.outbox.current.enqueue('brand-1', buildPayload('pending B'), {
      ownerId: 'user-1',
      write: server.saveCurrent,
    });
    await wait(0);
    server.saveFailure = null;

    const { composer } = await openComposer();
    expect(composer()).toMatchObject({ isLoaded: false, prompt: '' });

    await wait(RETRY_PERIOD);
    expect(composer()).toMatchObject({ isLoaded: true, prompt: 'pending B' });
  });

  it('never sends a queued draft under another user after an in-tab switch', async () => {
    const { rerender, type } = await openComposer();
    server.saveFailure = new Error('offline');
    type('user-1 text');
    await wait(QUIET_PERIOD);

    // user-2 signs in on this tab while user-1's write waits on its retry.
    world.userId = 'user-2';
    rerender({});
    server.saveFailure = null;
    await wait(RETRY_PERIOD);

    expect(server.drafts.size).toBe(0);
  });

  it('gives up on a rejected draft and says it could not be saved', async () => {
    const { composer, type } = await openComposer();
    server.saveFailure = Object.assign(new Error('Bad Request'), {
      name: 'ServiceOperationError',
      status: 400,
    });
    type('rejected');
    await wait(QUIET_PERIOD);
    expect(composer().saveStatus).toBe('failed');

    server.saveFailure = null;
    await wait(RETRY_PERIOD);

    expect(composer().saveStatus).toBe('failed');
    expect(server.drafts.size).toBe(0);
  });

  it('saves pending edits to the brand being left, not the next one', async () => {
    server.store('brand-2', 'draft of brand 2');
    const { composer, rerender, type } = await openComposer();

    type('for brand 1');
    rerender({ brandId: 'brand-2' });
    await wait(QUIET_PERIOD);

    expect(server.saved).toEqual([
      { brandId: 'brand-1', isKeepalive: true, prompt: 'for brand 1' },
    ]);
    expect(composer().prompt).toBe('draft of brand 2');
  });

  it('never shows the draft of a brand that was left before it arrived', async () => {
    server.store('brand-1', 'draft of brand 1');
    const release = server.hold();
    const { composer, rerender } = await openComposer();

    rerender({ brandId: 'brand-2' });
    release();
    await wait(QUIET_PERIOD);

    expect(composer()).toMatchObject({ isLoaded: true, prompt: '' });
    expect(server.saved).toEqual([]);
  });

  it('does not save while autosave is paused', async () => {
    const { type, unmount } = await openComposer({ isAutosaveEnabled: false });

    type('remix objective');
    await wait(QUIET_PERIOD);
    unmount();
    await wait(QUIET_PERIOD);

    expect(server.drafts.size).toBe(0);
  });
});
