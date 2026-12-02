import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioProjectCard } from './StudioProjectCard';

const routeScope = vi.hoisted(() => ({ brandSlug: '', orgSlug: '' }));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => routeScope,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

beforeEach(() => {
  routeScope.orgSlug = 'acme';
  routeScope.brandSlug = 'studio';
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

  it('shows the project, its state, each clip and the facts', () => {
    render(<StudioProjectCard action={editorCard()} />);

    expect(screen.getByText('Launch cut')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('Intro')).toBeInTheDocument();
    expect(screen.getByText('0:05')).toBeInTheDocument();
    expect(screen.getByText('0:03')).toBeInTheDocument();
    expect(screen.getByText('2 clips · 0:08')).toBeInTheDocument();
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
