import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { MediaLightboxProps } from '@genfeedai/props/layout/media-lightbox.props';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioProjectCard } from './StudioProjectCard';

const routeScope = vi.hoisted(() => ({ brandSlug: '', orgSlug: '' }));

const location = vi.hoisted(() => ({ pathname: '', search: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => routeScope,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

// The shared viewer and its thumbnail fetch real grants; here they only show
// which Library item they were handed.
vi.mock('@ui/layouts/lightbox/LightboxMedia', () => ({
  LightboxThumbnail: ({ item }: { item: IIngredient }) => (
    <span data-ingredient={item.id} />
  ),
}));

vi.mock('@ui/layouts/lightbox/MediaLightbox', () => ({
  default: ({ items, onClose, startIndex }: MediaLightboxProps) => (
    <div aria-label="Media viewer" role="dialog">
      <p>{`${items[startIndex].category} ${items[startIndex].id}`}</p>
      <p>{`${startIndex + 1} of ${items.length}`}</p>
      <button onClick={onClose} type="button">
        Close viewer
      </button>
    </div>
  ),
}));

beforeEach(() => {
  routeScope.orgSlug = 'acme';
  routeScope.brandSlug = 'studio';
  location.pathname = '/acme/studio/posts';
  location.search = '';
});

function editorCard(
  overrides: Partial<AgentUiActionOf<'studio_project_card'>> = {},
): AgentUiActionOf<'studio_project_card'> {
  return {
    app: 'editor',
    ctas: [
      {
        action: 'send_prompt',
        label: 'Export it',
        payload: { prompt: 'Export Editor project project-1.' },
      },
    ],
    facts: ['2 clips', '0:08'],
    id: 'studio-project-editor-project-1',
    openHref: '/editor/project-1',
    previewAspect: 'landscape',
    previews: [
      { caption: 'Intro', durationSeconds: 5, id: 'clip-1' },
      { durationSeconds: 3, id: 'clip-2' },
    ],
    projectId: 'project-1',
    projectState: 'draft',
    title: 'Launch cut',
    type: 'studio_project_card',
    ...overrides,
  };
}

describe('StudioProjectCard', () => {
  it('opens the project in its app, scoped to the current brand', () => {
    render(<StudioProjectCard action={editorCard()} />);

    expect(
      screen.getByRole('link', { name: 'Open in Editor' }),
    ).toHaveAttribute('href', '/acme/studio/editor/project-1');
    expect(
      screen.getByRole('link', { name: 'Open Launch cut in Editor' }),
    ).toHaveAttribute('href', '/acme/studio/editor/project-1');
  });

  it('opens the project beside the conversation, on its own page', () => {
    location.pathname = '/acme/studio/agent/thread-1';
    location.search = 'keep=1';
    render(<StudioProjectCard action={editorCard()} />);

    for (const link of screen.getAllByRole('link')) {
      expect(link).toHaveAttribute(
        'href',
        '/acme/studio/agent/thread-1?keep=1&tool=editor%3Aproject-1',
      );
    }
  });

  it('keeps the page link for an app without a panel', () => {
    location.pathname = '/acme/studio/agent/thread-1';
    render(
      <StudioProjectCard
        action={editorCard({
          app: 'storyboard',
          openHref: '/storyboard/run-1',
          projectId: 'run-1',
        })}
      />,
    );

    for (const link of screen.getAllByRole('link')) {
      expect(link).toHaveAttribute('href', '/acme/studio/storyboard/run-1');
    }
  });

  it('shows the project, its state, each clip and the facts', () => {
    render(<StudioProjectCard action={editorCard()} />);

    expect(screen.getByText('Launch cut')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('Intro')).toBeInTheDocument();
    expect(screen.getByText('0:05')).toBeInTheDocument();
    expect(screen.getByText('0:03')).toBeInTheDocument();
    expect(
      screen.getByText(metaLineText('2 clips · 0:08')),
    ).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('sends a follow-up back to the thread', () => {
    const onUiAction = vi.fn();
    render(<StudioProjectCard action={editorCard()} onUiAction={onUiAction} />);

    fireEvent.click(screen.getByRole('button', { name: 'Export it' }));

    expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
      prompt: 'Export Editor project project-1.',
    });
  });

  it('plays a finished clip in the full-width viewer, inside the thread', () => {
    render(
      <StudioProjectCard
        action={editorCard({
          previews: [
            {
              caption: 'Intro',
              durationSeconds: 5,
              id: 'clip-1',
              media: { ingredientId: 'video-1', kind: 'video' },
            },
            { durationSeconds: 3, id: 'clip-2' },
            {
              id: 'clip-3',
              media: { ingredientId: 'image-3', kind: 'image' },
            },
          ],
        })}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Play clip 2' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View image 3' }));

    const viewer = screen.getByRole('dialog', { name: 'Media viewer' });
    expect(within(viewer).getByText('IMAGE image-3')).toBeInTheDocument();
    expect(within(viewer).getByText('2 of 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close viewer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play clip 1' }));

    expect(screen.getByText('VIDEO video-1')).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
  });

  it('shows progress while the app is still working', () => {
    render(
      <StudioProjectCard
        action={editorCard({
          app: 'motion',
          ctas: [],
          openHref: '/motion/visual-1',
          previews: [],
          progress: 40,
          projectId: 'visual-1',
          projectState: 'running',
          title: 'Logo sting',
        })}
      />,
    );

    expect(
      screen.getByRole('progressbar', { name: 'Motion progress' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open in Motion' }),
    ).toHaveAttribute('href', '/acme/studio/motion/visual-1');
  });
});
