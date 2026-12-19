import '@testing-library/jest-dom/vitest';
import './tests/restore-worker-globals';
import { cleanup } from '@testing-library/react';
import { preloadButtonTooltip } from '@ui/primitives/button-tooltip';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import './tests/get-animations.stub';
import './tests/popover.stub';
import './tests/image-loading.stub';
import './tests/server-only.stub';

// Per-file reset for `isolate: false` (vitest.config.mts). Vitest runs the setup
// files again before every spec file, so each file starts with a fresh module
// registry, real timers and no stub or spy left by the file that ran before it
// in the same worker. `vi.hoisted` lifts it above the imports of this file: the
// registry is cleared before they load, so they are evaluated again per file.
// Keep it at the top level, not in a hook: a reset between the tests of one
// file would undo stubs that file set up on purpose.
vi.hoisted(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();

  // `vi.unstubAllEnvs()` only restores keys set through `vi.stubEnv()`. Specs
  // also assign and delete `process.env` keys directly. The environment the
  // worker started with is kept on `globalThis`, which outlives the module
  // registry, and put back here.
  const workerScope = globalThis as typeof globalThis & {
    webTestEnvBaseline?: Record<string, string | undefined>;
  };
  workerScope.webTestEnvBaseline ??= { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (!(key in workerScope.webTestEnvBaseline)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, workerScope.webTestEnvBaseline);
});

// The preload is a cold dynamic import of Radix Tooltip through Vite's
// transform pipeline, once per test file in a fresh module graph. On a loaded CI
// runner (hundreds of jsdom files contending for one Vite server) a single
// import has taken longer than Vitest's 10s default hook timeout and failed the
// whole file (#5571), so hooks that wait for imports get a budget to match.
const IMPORT_HOOK_TIMEOUT_MS = 60_000;

// The app renders every `Button` under the root `TooltipProvider`, where a
// tooltip button renders its final node at once. Tests mount components
// without that provider, so `Button` defers its tooltip and remounts the
// button's DOM node when the hint loads, mid-test: focus drops to <body> and
// queried nodes go stale. Loading it first gives the app's single render.
// It runs as a hook, not an import, so a test's own `vi.mock` of the tooltip
// module still applies.
beforeAll(async () => {
  await preloadButtonTooltip();
}, IMPORT_HOOK_TIMEOUT_MS);

// Files share one module registry (`isolate: false`). A lazy import that a spec
// leaves running would carry on while the next file sets up, after the registry
// reset but before that file's `vi.mock` calls apply. The modules it loads then
// keep the real dependency, and the next file gets them from the registry.
// Waiting here keeps such an import inside the file that started it.
afterAll(async () => {
  await vi.dynamicImportSettled();
}, IMPORT_HOOK_TIMEOUT_MS);

// jsdom ships no IntersectionObserver, so anything rendering `LazyLoad` (via
// `useIntersectionObserver`) throws on mount. Mirrors the stub in
// packages/ui/src/components/tests/setup.ts — must be a class, not vi.fn(), to
// work as a constructor in the vitest 4 fork pool.
global.IntersectionObserver = class IntersectionObserver {
  readonly root = null;
  readonly rootMargin = '0px';
  readonly thresholds = [0];
  disconnect() {
    /* noop mock */
  }
  observe() {
    /* noop mock */
  }
  unobserve() {
    /* noop mock */
  }
  takeRecords() {
    return [];
  }
} as unknown as typeof globalThis.IntersectionObserver;
window.IntersectionObserver = global.IntersectionObserver;

// jsdom ships no ResizeObserver either, and Radix (`useSize`), cmdk and the
// panel layouts measure on mount. Same class-not-vi.fn() constraint as above.
global.ResizeObserver = class ResizeObserver {
  disconnect() {
    /* noop mock */
  }
  observe() {
    /* noop mock */
  }
  unobserve() {
    /* noop mock */
  }
} as unknown as typeof globalThis.ResizeObserver;
window.ResizeObserver = global.ResizeObserver;

// Node 22+ ships an experimental global `localStorage`/`sessionStorage`
// accessor that shadows jsdom's own Storage implementation, because
// vitest-environment-jsdom aliases `window` to the Node global object rather
// than a standalone jsdom window. Node's accessor stays inert (returns
// `undefined`) unless the process is launched with `--localstorage-file`, so
// any unguarded `localStorage.setItem(...)` throws
// `Cannot read properties of undefined`. Provide a real in-memory Storage so
// persisted zustand stores, storage-backed hooks, and analytics dedupe
// utilities behave the way they do in a browser.
function createMemoryStorage(): Storage {
  let store: Record<string, string> = {};
  return {
    clear: () => {
      store = {};
    },
    getItem: (key: string) => (key in store ? store[key] : null),
    key: (index: number) => Object.keys(store)[index] ?? null,
    get length() {
      return Object.keys(store).length;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    setItem: (key: string, value: string) => {
      store[key] = String(value);
    },
  } as unknown as Storage;
}

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: createMemoryStorage(),
  writable: true,
});
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: createMemoryStorage(),
  writable: true,
});

// Explicitly unmount React trees and clear the jsdom document after every test.
// RTL auto-cleanup already runs when a global afterEach exists, but making it
// explicit (plus dropping detached body/head nodes) bounds per-file DOM growth
// in the reused forks worker, which is the main driver of the shard OOM.
// Components keep UI state in the URL (a table's open row is `?selected=`),
// so each test starts from the address the file started on.
const INITIAL_URL = window.location.href;

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.head.replaceChildren();
  window.history.replaceState(null, '', INITIAL_URL);
});
