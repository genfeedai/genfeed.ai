// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowTemplate } from '@/features/workflows/services/workflow-api';
import { pickTechniques } from './use-agent-start-techniques';

const mocks = vi.hoisted(() => ({
  techniques: [] as Array<{
    description: string;
    id: string;
    name: string;
  }>,
}));

vi.mock('next-intl', async () => {
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { default: common } = await import(
    '../../../../messages/en/common.json'
  );
  const { default: studioPlayground } = await import(
    '../../../../messages/en/pages/studioPlayground.json'
  );
  return {
    useTranslations: createTranslateFromCatalog({
      common,
      pages: { studioPlayground },
    }),
  };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/~${path}` }),
}));

vi.mock('./use-agent-start-techniques', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-agent-start-techniques')>()),
  useAgentStartTechniques: () => mocks.techniques,
}));

vi.mock('@ui/display/masonry/Masonry', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

const { AgentStartScreen } = await import('./AgentStartScreen');

describe('AgentStartScreen', () => {
  beforeEach(() => {
    mocks.techniques = [];
  });

  it('switches to Quick create through the Playground link', () => {
    render(<AgentStartScreen onSend={vi.fn()} />);

    expect(screen.getByRole('link', { name: 'Quick create' })).toHaveAttribute(
      'href',
      '/acme/~/playground',
    );
    expect(screen.getByRole('link', { name: 'Agent' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('sends a Start here prompt as the first message', () => {
    const onSend = vi.fn();
    render(<AgentStartScreen onSend={onSend} />);

    const section = screen
      .getByRole('heading', { name: 'Start here' })
      .closest('section');
    expect(section).not.toBeNull();
    const [firstTile] = within(section as HTMLElement).getAllByTestId(
      'prompt-gallery-tile',
    );
    fireEvent.click(firstTile);

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[0]).toEqual(expect.any(String));
    expect(onSend.mock.calls[0]?.[0]).not.toBe('');
  });

  it('leaves Techniques out until workflow templates arrive', () => {
    render(<AgentStartScreen onSend={vi.fn()} />);

    expect(
      screen.queryByRole('heading', { name: 'Techniques' }),
    ).not.toBeInTheDocument();
  });

  it('shows Techniques as text tiles that ask the Orchestrator to run them', () => {
    mocks.techniques = [
      {
        description: 'Turn one idea into a week of posts.',
        id: 'weekly-batch',
        name: 'Weekly batch',
      },
    ];
    const onSend = vi.fn();
    render(<AgentStartScreen onSend={onSend} />);

    const section = screen
      .getByRole('heading', { name: 'Techniques' })
      .closest('section') as HTMLElement;
    expect(within(section).getByText('Technique')).toBeInTheDocument();
    expect(
      within(section).getByText('Turn one idea into a week of posts.'),
    ).toBeInTheDocument();
    expect(within(section).queryByRole('img')).not.toBeInTheDocument();

    fireEvent.click(within(section).getByTestId('prompt-gallery-tile'));

    expect(onSend).toHaveBeenCalledWith(
      'Run the "Weekly batch" technique for my brand.',
    );
  });
});

describe('pickTechniques', () => {
  const template = (id: string, featuredRank?: number): WorkflowTemplate => ({
    category: 'content',
    description: id,
    featuredRank,
    id,
    name: id,
  });

  it('puts curated templates first and keeps eight', () => {
    const picked = pickTechniques([
      template('a'),
      template('b', 2),
      template('c', 1),
      ...['d', 'e', 'f', 'g', 'h', 'i', 'j'].map((id) => template(id)),
    ]);

    expect(picked.map((item) => item.id)).toEqual([
      'c',
      'b',
      'a',
      'd',
      'e',
      'f',
      'g',
      'h',
    ]);
  });
});
