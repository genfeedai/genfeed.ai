import '@testing-library/jest-dom/vitest';
import { preloadButtonTooltip } from '@ui/primitives/button-tooltip';
import * as React from 'react';
import { afterAll, beforeAll, vi } from 'vitest';
import './get-animations.stub';
import '../../ui/tests/popover.stub';

// The preload is a cold dynamic import of Radix Tooltip through Vite's
// transform pipeline, once per test file in a fresh module graph. On a loaded CI
// runner (hundreds of jsdom files contending for one Vite server) a single
// import has taken longer than Vitest's 10s default hook timeout and failed the
// whole file (#5571), so give this hook a budget that matches its cost.
const TOOLTIP_PRELOAD_TIMEOUT_MS = 60_000;

// Tests mount components without the app's root `TooltipProvider`, so a
// tooltip `Button` would defer its hint and remount its DOM node when the hint
// loads, mid-test. Loading it first gives the app's single render; as a hook
// rather than an import, a test's own `vi.mock` of the tooltip still applies.
beforeAll(async () => {
  await preloadButtonTooltip();
}, TOOLTIP_PRELOAD_TIMEOUT_MS);

if (typeof global.document === 'undefined') {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    pretendToBeVisual: true,
    resources: 'usable',
    url: 'http://localhost',
  });
  global.document = dom.window.document;
  global.window = dom.window as unknown as Window & typeof globalThis;
  global.navigator = dom.window.navigator;
}

function createStorageMock(): Storage {
  const store = new Map<string, string>();

  return {
    get length() {
      return store.size;
    },
    clear: vi.fn(() => {
      store.clear();
    }),
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    key: vi.fn((index: number) => Array.from(store.keys())[index] ?? null),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, String(value));
    }),
  };
}

if (!window.localStorage) {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: createStorageMock(),
  });
}

// Make React globally available
globalThis.React = React;

// Mock console.error to reduce noise in tests (except for actual errors)
const originalConsoleError = console.error;
beforeAll(() => {
  console.error = (...args: unknown[]) => {
    const message = args[0];
    // Let actual errors through, but suppress React warnings about missing providers etc.
    if (
      typeof message === 'string' &&
      (message.includes('Warning:') ||
        message.includes('Consider adding an error boundary') ||
        message.includes('validateDOMNesting'))
    ) {
      return;
    }
    originalConsoleError(...args);
  };
});

afterAll(() => {
  console.error = originalConsoleError;
});

// Mock ResizeObserver — must be a class (not vi.fn) to work as constructor in vitest 4 fork pool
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

// Mock IntersectionObserver — must be a class for the same reason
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

// Mock window.matchMedia
Object.defineProperty(window, 'matchMedia', {
  value: vi.fn().mockImplementation((query: string) => ({
    addEventListener: vi.fn(),
    addListener: vi.fn(),
    dispatchEvent: vi.fn(),
    matches: false,
    media: query,
    onchange: null,
    removeEventListener: vi.fn(),
    removeListener: vi.fn(),
  })),
  writable: true,
});

// Mock window.scrollTo
Object.defineProperty(window, 'scrollTo', {
  value: vi.fn(),
  writable: true,
});

// jsdom lacks several DOM APIs that floating-ui / radix dropdowns and
// listbox overlays call when opened (hit-testing + pointer capture +
// scroll). Stub them so component tests can render/interact.
if (!Document.prototype.elementFromPoint) {
  Document.prototype.elementFromPoint = () => null;
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = vi.fn();
}
if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = vi.fn();
}

// jsdom's Range implements no geometry, but ProseMirror's composition/coords
// tracking creates a Range and calls getClientRects()/getBoundingClientRect()
// on it (e.g. when an IME composition is active). Without these the composing
// contenteditable editor throws "target.getClientRects is not a function" as an
// unhandled error and fails the run even though every assertion passes. Return
// empty geometry so the composition path is a no-op in tests.
const createEmptyDomRect = (): DOMRect =>
  ({
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    toJSON: () => ({}),
    top: 0,
    width: 0,
    x: 0,
    y: 0,
  }) as DOMRect;

const createEmptyDomRectList = (): DOMRectList =>
  ({
    item: () => null,
    length: 0,
    [Symbol.iterator]: [][Symbol.iterator].bind([]),
  }) as unknown as DOMRectList;

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => createEmptyDomRectList();
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () => createEmptyDomRect();
}

// Mock fetch
global.fetch = vi.fn();

// Mock next/navigation
vi.mock('next/navigation', () => ({
  useParams: () => ({
    brandSlug: 'test-brand',
    orgSlug: 'test-org',
  }),
  usePathname: () => '/',
  useRouter: () => ({
    back: vi.fn(),
    prefetch: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

// Mock next/image
vi.mock('next/image', () => ({
  default: ({ src, alt, ...props }: { src: string; alt: string }) =>
    React.createElement('img', { alt, src, ...props }),
}));

// Mock @genfeedai/auth-client/react — nearly all components use useAuth/useUser/useOrganization
vi.mock('@genfeedai/auth-client/react', () => ({
  BetterAuthProvider: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  SignedIn: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  SignedOut: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  useAuth: () => ({
    getToken: vi.fn().mockResolvedValue('mock-token'),
    isLoaded: true,
    isSignedIn: true,
    orgId: 'org_test123',
    sessionId: 'sess_test123',
    userId: 'user_test123',
  }),
  useOrganization: () => ({
    isLoaded: true,
    membership: { role: 'org:admin' },
    organization: { id: 'org_test123', name: 'Test Org' },
  }),
  useOrganizationList: () => ({
    isLoaded: true,
    setActive: vi.fn(),
    userMemberships: { data: [] },
  }),
  useUser: () => ({
    isLoaded: true,
    isSignedIn: true,
    user: {
      emailAddresses: [{ emailAddress: 'test@example.com', id: 'email_1' }],
      firstName: 'Test',
      fullName: 'Test User',
      id: 'user_test123',
      imageUrl: 'https://example.com/avatar.png',
      lastName: 'User',
      primaryEmailAddress: { emailAddress: 'test@example.com' },
    },
  }),
}));

// Library-specific mocks (recharts, react-query, react-hook-form) have been
// moved to opt-in helpers in tests/mocks/ and test-utils.tsx. Tests that need
// them should import the relevant mock or use the provided wrapper/helpers.

// Mock CSS and static file imports
vi.mock('*.css', () => ({}));
vi.mock('*.png', () => 'test-image.png');
vi.mock('*.jpg', () => 'test-image.jpg');
vi.mock('*.jpeg', () => 'test-image.jpeg');
vi.mock('*.gif', () => 'test-image.gif');
vi.mock('*.svg', () => 'test-image.svg');
vi.mock('*.webp', () => 'test-image.webp');

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../apps/web/tests/next-intl.stub'
  );
  return {
    useTranslations: (namespace = 'common') => translateFromCatalog(namespace),
  };
});

// Import our global mocks to set up automatic module mocking
import '@agent-tests/global-mocks';
