import { queryClientWrapper } from '@app-tests/query-client.harness';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { TooltipProvider } from '@ui/primitives/tooltip';
import { type ComponentType, lazy, type ReactNode, Suspense } from 'react';
import { prerender } from 'react-dom/static';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pickCatalogTechniques } from '@/features/agents/start-screen/pick-techniques.util';
import SignedOutShell from './SignedOutShell';
import SignedOutThread from './SignedOutThread';

// The shared test setup needs jsdom; the page's own modules load as on a server.
const leaveBrowser = vi.hoisted(() => {
  const leave = () => {
    vi.stubGlobal('document', undefined);
    vi.stubGlobal('window', undefined);
  };
  leave();
  return leave;
});

// Vitest gets the Pages Router's version, which waits for no code.
vi.mock('next/dynamic', () => ({
  default: (
    load: () => Promise<
      ComponentType<object> | { default: ComponentType<object> }
    >,
    options?: { loading?: () => ReactNode; ssr?: boolean },
  ) => {
    const Lazy = lazy(async () => {
      const loadedModule = await load();
      return 'default' in loadedModule
        ? loadedModule
        : { default: loadedModule };
    });
    return (props: object) => (
      <Suspense fallback={options?.loading?.()}>
        {options?.ssr === false ? null : <Lazy {...props} />}
      </Suspense>
    );
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useParams: () => ({}),
  usePathname: () => '/login/start',
  useRouter: () => ({ push: vi.fn() }),
  // What Next does with it in a page that is rendered ahead of a request.
  useSearchParams: () => {
    throw new Error('useSearchParams leaves the page out of the HTML');
  },
}));

/** Account code that has no use here and is most of the agent's size. */
const loaded = vi.hoisted(() => [] as string[]);

vi.mock('@genfeedai/agent/components/UiActionRenderer', () => {
  loaded.push('result cards');
  return { UiActionRenderer: () => null };
});
vi.mock('@/components/topbars/credits-bar/AccountCredits', () => {
  loaded.push('credits');
  return { default: () => null };
});
vi.mock('@genfeedai/contexts/user/brand-context/brand-provider', () => {
  loaded.push('brand provider');
  return { BrandProvider: () => null };
});

beforeEach(() => {
  // Vitest puts the globals back before each test.
  leaveBrowser();
  // Next also leaves out whatever asks for a random number while it renders.
  vi.spyOn(Math, 'random').mockImplementation(() => {
    throw new Error('Math.random leaves the component out of the HTML');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('is in the HTML before any code runs, without the account code', async () => {
  const Wrapper = queryClientWrapper();
  const { prelude } = await prerender(
    <Wrapper>
      <TooltipProvider>
        <SignedOutShell>
          <SignedOutThread
            techniques={pickCatalogTechniques(WORKFLOW_CATALOG_DATA)}
          />
        </SignedOutShell>
      </TooltipProvider>
    </Wrapper>,
  );
  const html = await new Response(prelude).text();

  expect(html).toMatch(/<h1[^>]*>What do you want to make\?<\/h1>/);
  expect(html).toMatch(/<textarea[^>]*aria-label="Conversation prompt"/);
  expect(html).toContain('data-testid="agent-start-screen"');
  expect(loaded).toEqual([]);
});
