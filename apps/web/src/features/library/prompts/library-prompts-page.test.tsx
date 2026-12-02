import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import '@testing-library/jest-dom/vitest';
import { selectFilterOption } from '@app-tests/filter-menu.helpers';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryPromptsPage from './library-prompts-page';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  isPlaygroundAvailable: true,
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand-x${path}` }),
}));
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => mocks.isPlaygroundAvailable,
}));

const PROMPTS: PromptCatalogPrompt[] = [
  {
    description: 'A narrated screen demonstration.',
    key: 'ad-screen-demo',
    label: 'Screen demo prompt',
    mediaType: 'video',
    text: 'Create a {{aspectRatio}} video.\n\nSay "{{dialogue}}".',
  },
  {
    description: 'A clean product still.',
    key: 'product-packshot',
    label: 'Packshot prompt',
    mediaType: 'image',
    text: 'A product on a white sweep.',
  },
];

function renderPage() {
  return render(
    <ContextSidebarProvider>
      <LibraryPromptsPage prompts={PROMPTS} />
      <ContextSidebarOutlet />
    </ContextSidebarProvider>,
  );
}

function tile(title: string): HTMLElement {
  const found = screen
    .getAllByTestId('library-prompt-tile')
    .find((element) => within(element).queryByText(title));
  if (!found) throw new Error(`No tile titled ${title}`);
  return found;
}

describe('LibraryPromptsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isPlaygroundAvailable = true;
  });

  it('shows a tile per prompt with its kind, the trailing "prompt" cut from the title', () => {
    renderPage();

    expect(screen.getAllByTestId('library-prompt-tile')).toHaveLength(2);
    expect(within(tile('Screen demo')).getByText('Screen demo')).toBeVisible();
    expect(tile('Packshot')).toHaveTextContent('Image prompt');
  });

  it('narrows by what a prompt makes and by search, and clears both', async () => {
    const user = userEvent.setup();
    renderPage();

    await selectFilterOption(user, 'Makes', 'Video');
    expect(screen.getAllByTestId('library-prompt-tile')).toHaveLength(1);
    expect(tile('Screen demo')).toBeVisible();

    await user.type(screen.getByLabelText('Search prompts'), 'zzz');
    expect(
      await screen.findByText('No prompts match these filters.'),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getAllByTestId('library-prompt-tile')).toHaveLength(2);
  });

  it('opens a prompt without values in the Playground with its composer', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      within(tile('Packshot')).getByRole('button', { name: 'Use' }),
    );

    expect(mocks.push).toHaveBeenCalledTimes(1);
    const [target] = mocks.push.mock.calls[0] as [string];
    const [path, query] = target.split('?');
    expect(path).toBe('/acme/brand-x/playground');
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      prompt: 'A product on a white sweep.',
      type: 'image',
    });
  });

  it('asks for the values first and opens the filled prompt', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      within(tile('Screen demo')).getByRole('button', { name: 'Use' }),
    );
    expect(mocks.push).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Aspect ratio'), '9:16');
    expect(screen.getByTestId('library-prompt-preview')).toHaveTextContent(
      'Create a 9:16 video.',
    );
    expect(screen.getByTestId('library-prompt-preview')).toHaveTextContent(
      '{{dialogue}}',
    );
    await user.type(screen.getByLabelText('Dialogue'), 'Hello');
    await user.click(
      screen.getByRole('button', { name: 'Open in Playground' }),
    );

    const [target] = mocks.push.mock.calls[0] as [string];
    const params = new URLSearchParams(target.split('?')[1]);
    expect(params.get('prompt')).toBe('Create a 9:16 video.\n\nSay "Hello".');
    expect(params.get('type')).toBe('video');
  });

  it('shows the prompt in the side panel without leaving the page', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(tile('Screen demo'));

    const panel = await screen.findByTestId('library-prompt-details-panel');
    expect(
      within(panel).getByText('A narrated screen demonstration.'),
    ).toBeVisible();
    expect(within(panel).getByText('Aspect ratio, Dialogue')).toBeVisible();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('offers no Use when the organization has no Playground', () => {
    mocks.isPlaygroundAvailable = false;
    renderPage();

    expect(
      screen.queryByRole('button', { name: 'Use' }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId('library-prompt-tile')).toHaveLength(2);
  });
});
