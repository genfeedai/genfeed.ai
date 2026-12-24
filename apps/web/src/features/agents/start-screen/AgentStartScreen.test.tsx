// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { MediaType } from '@genfeedai/contracts';
import { SHOWCASE_WORKFLOW_TEMPLATE_IDS } from '@genfeedai/contracts/constants/showcase-workflow-template-ids.constant';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TooltipProvider } from '@ui/primitives/tooltip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentStartOutput,
  AgentStartTechnique,
  AgentStartTrend,
} from '@/features/agents/props/agent-start-screen.props';
import type { WorkflowTemplate } from '@/features/workflows/services/workflow-api';
import { pickCatalogTechniques, pickTechniques } from './pick-techniques.util';

const mocks = vi.hoisted(() => ({
  media: {
    isLoading: false,
    outputs: [] as AgentStartOutput[],
    trends: [] as AgentStartTrend[],
  },
  techniques: [] as AgentStartTechnique[],
}));

vi.mock('next-intl', async () => {
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { default: common } = await import(
    '../../../../messages/en/common.json'
  );
  return { useTranslations: createTranslateFromCatalog({ common }) };
});

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/acme/~/agent/new',
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/~${path}` }),
}));

vi.mock('./use-agent-start-techniques', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-agent-start-techniques')>()),
  useAgentStartTechniques: () => mocks.techniques,
}));

vi.mock('./use-agent-start-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-agent-start-media')>()),
  useAgentStartMedia: () => mocks.media,
}));

const { AgentStartScreen } = await import('./AgentStartScreen');

function renderStartScreen() {
  const onSend = vi.fn();
  render(
    <TooltipProvider>
      <AgentStartScreen onSend={onSend} />
    </TooltipProvider>,
  );
  return onSend;
}

function sectionCards(name: string) {
  const section = screen
    .getByRole('heading', { name })
    .closest('section') as HTMLElement;
  return within(section).queryAllByRole('button');
}

describe('AgentStartScreen', () => {
  beforeEach(() => {
    mocks.media = { isLoading: false, outputs: [], trends: [] };
    mocks.techniques = [];
  });

  it('keeps Agent on this page and links Quick create to the Playground', () => {
    renderStartScreen();

    expect(screen.getByRole('link', { name: 'Quick create' })).toHaveAttribute(
      'href',
      '/acme/~/playground',
    );
    const agent = screen.getByRole('link', { name: 'Agent' });
    expect(agent).toHaveAttribute('aria-current', 'page');
    expect(agent).toHaveAttribute('href', '/acme/~/agent/new');
  });

  it('shows every sample prompt under its picture and sends what it says', () => {
    const onSend = renderStartScreen();

    const cards = sectionCards('Start here');
    expect(cards).toHaveLength(6);
    for (const card of cards) {
      expect(card.querySelector('img')).toHaveAttribute('src');
      expect(card.textContent).not.toContain('{{');
    }

    fireEvent.click(cards[0]);
    expect(onSend).toHaveBeenCalledWith(cards[0].textContent);
  });

  it('puts the brand’s outputs and trends before the samples', () => {
    mocks.media.outputs = [
      { id: 'o1', pictureUrl: 'https://cdn.test/o1.webp', prompt: 'A red car' },
    ];
    mocks.media.trends = [
      { id: 't1', pictureUrl: 'https://cdn.test/t1.webp', topic: 'Slow TV' },
    ];
    const onSend = renderStartScreen();

    const cards = sectionCards('Start here');
    expect(cards).toHaveLength(8);
    expect(cards[0]).toHaveTextContent('A red car');
    expect(cards[0].querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.test/o1.webp',
    );

    fireEvent.click(cards[1]);
    expect(onSend).toHaveBeenCalledWith(
      'Make a post about the trend "Slow TV".',
    );
  });

  it('holds the cards back until the brand’s pictures are in', () => {
    mocks.media.isLoading = true;
    renderStartScreen();

    expect(sectionCards('Start here')).toHaveLength(0);
  });

  it('leaves Techniques out until workflow templates arrive', () => {
    renderStartScreen();

    expect(
      screen.queryByRole('heading', { name: 'Techniques' }),
    ).not.toBeInTheDocument();
  });

  it('shows a Technique as a picture that asks the agent to run it', () => {
    mocks.techniques = [
      {
        pictureUrl: 'https://cdn.test/batch.webp',
        template: template('weekly-batch', { name: 'Weekly batch' }),
      },
    ];
    const onSend = renderStartScreen();

    const [card] = sectionCards('Techniques');
    expect(card.querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.test/batch.webp',
    );
    fireEvent.click(card);

    expect(onSend).toHaveBeenCalledWith(
      'Run the "Weekly batch" technique for my brand.',
    );
  });
});

function template(
  id: string,
  overrides: Partial<WorkflowTemplate> = {},
): WorkflowTemplate {
  return { category: 'content', description: id, id, name: id, ...overrides };
}

describe('pickTechniques', () => {
  const image = (id: string): Partial<WorkflowTemplate> => ({
    exampleOutput: {
      mediaType: MediaType.IMAGE,
      url: `https://cdn.test/${id}.webp`,
    },
  });

  it('puts curated templates first and keeps eight', () => {
    const picked = pickTechniques([
      template('a', image('a')),
      template('b', { ...image('b'), featuredRank: 2 }),
      template('c', { ...image('c'), featuredRank: 1 }),
      ...['d', 'e', 'f', 'g', 'h', 'i', 'j'].map((id) =>
        template(id, image(id)),
      ),
    ]);

    expect(picked.map((item) => item.template.id)).toEqual([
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

  it('uses a video’s poster and leaves out a template with no picture', () => {
    const video = (posterUrl?: string): Partial<WorkflowTemplate> => ({
      exampleOutput: {
        mediaType: MediaType.VIDEO,
        ...(posterUrl ? { posterUrl } : {}),
        url: 'https://cdn.test/clip.mp4',
      },
    });

    expect(
      pickTechniques([
        template('no-picture', { featuredRank: 1 }),
        template('no-poster', video()),
        template('poster', video('https://cdn.test/poster.webp')),
      ]).map(({ pictureUrl, template: { id } }) => [id, pictureUrl]),
    ).toEqual([['poster', 'https://cdn.test/poster.webp']]);
  });
});

describe('pickCatalogTechniques', () => {
  it('puts the catalog’s showcase workflows first, each with a picture', () => {
    const picked = pickCatalogTechniques(WORKFLOW_CATALOG_DATA);
    const catalogKeys = new Set(WORKFLOW_CATALOG_DATA.map(({ key }) => key));
    const showcase = SHOWCASE_WORKFLOW_TEMPLATE_IDS.filter((id) =>
      catalogKeys.has(id),
    );

    expect(picked).toHaveLength(8);
    expect(
      picked.slice(0, showcase.length).map(({ template: { id } }) => id),
    ).toEqual(showcase);
    for (const { pictureUrl, template: shown } of picked) {
      expect(pictureUrl).toMatch(/^https:/);
      expect(shown.name).toBeTruthy();
    }
  });
});
