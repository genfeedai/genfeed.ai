// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { MediaType } from '@genfeedai/contracts';
import { SHOWCASE_WORKFLOW_TEMPLATE_IDS } from '@genfeedai/contracts/constants/showcase-workflow-template-ids.constant';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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

function StartScreen({ onSend = vi.fn() }: { onSend?: () => void }) {
  return (
    <TooltipProvider>
      <AgentStartScreen onSend={onSend} />
    </TooltipProvider>
  );
}

function renderStartScreen() {
  const onSend = vi.fn();
  render(<StartScreen onSend={onSend} />);
  return onSend;
}

/** The card a button covers: its picture, title and frame. */
function cardOf(button: HTMLElement) {
  return button.closest('[data-testid="agent-start-card"]') as HTMLElement;
}

/** The shape and width of every tile in a section, loading or not. */
function tileShapes(name: string) {
  const section = screen
    .getByRole('heading', { name })
    .closest('section') as HTMLElement;
  return [...section.querySelectorAll('.masonry-item')].map(
    (tile) =>
      tile.querySelector<HTMLElement>('[style*="aspect-ratio"]')?.style
        .aspectRatio,
  );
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

  it('shows every sample prompt on its picture and sends what it says', () => {
    const onSend = renderStartScreen();

    const cards = sectionCards('Start here');
    expect(cards).toHaveLength(6);
    for (const card of cards) {
      expect(cardOf(card).querySelector('img')).toHaveAttribute('src');
      expect(cardOf(card).textContent).not.toContain('{{');
    }

    fireEvent.click(cards[0]);
    expect(onSend).toHaveBeenCalledWith(cardOf(cards[0]).textContent);
  });

  it('puts the brand’s outputs and trends before the samples', () => {
    mocks.media.outputs = [
      {
        aspectRatio: '1 / 1',
        id: 'o1',
        pictureUrl: 'https://cdn.test/o1.webp',
        prompt: 'A red car',
      },
    ];
    mocks.media.trends = [
      {
        aspectRatio: '4 / 5',
        id: 't1',
        pictureUrl: 'https://cdn.test/t1.webp',
        topic: 'Slow TV',
      },
    ];
    const onSend = renderStartScreen();

    const cards = sectionCards('Start here');
    expect(cards).toHaveLength(8);
    expect(cards[0]).toHaveAccessibleName('A red car');
    expect(cardOf(cards[0]).querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.test/o1.webp',
    );

    fireEvent.click(cards[1]);
    expect(onSend).toHaveBeenCalledWith(
      'Make a post about the trend "Slow TV".',
    );
  });

  it('keeps every picture in its own shape', () => {
    mocks.media.outputs = [
      {
        aspectRatio: '1080 / 1920',
        id: 'tall',
        pictureUrl: 'https://cdn.test/tall.webp',
        prompt: 'Tall',
      },
      {
        aspectRatio: '1024 / 1024',
        id: 'square',
        pictureUrl: 'https://cdn.test/square.webp',
        prompt: 'Square',
      },
    ];
    mocks.media.trends = [
      {
        aspectRatio: '16 / 9',
        id: 'wide',
        pictureUrl: 'https://cdn.test/wide.webp',
        topic: 'Wide',
      },
    ];
    renderStartScreen();

    expect(tileShapes('Start here').slice(0, 3)).toEqual([
      '1080 / 1920',
      '1024 / 1024',
      '16 / 9',
    ]);
  });

  it('shows a YouTube trend from the middle, between its black bars', () => {
    mocks.media.trends = [
      {
        aspectRatio: '16 / 9',
        focus: 'center',
        id: 'yt',
        pictureUrl: 'https://cdn.test/hqdefault.jpg',
        topic: 'Barred',
      },
    ];
    renderStartScreen();

    const [trend, sample] = sectionCards('Start here').map((card) =>
      cardOf(card).querySelector('img'),
    );
    expect(trend?.style.objectPosition).toBe('center');
    expect(sample?.style.objectPosition).toBe('top');
  });

  it('leaves out a card whose picture does not load', () => {
    renderStartScreen();
    const [broken] = sectionCards('Start here');
    const name = broken.getAttribute('aria-label') as string;
    fireEvent.error(cardOf(broken).querySelector('img') as HTMLImageElement);

    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(sectionCards('Start here')).toHaveLength(5);
  });

  it('plays an item’s own video only while the pointer is on it', async () => {
    mocks.media.outputs = [
      {
        aspectRatio: '9 / 16',
        id: 'clip',
        pictureUrl: 'https://cdn.test/clip.webp',
        prompt: 'A clip',
        videoUrl: 'https://cdn.test/clip.mp4',
      },
    ];
    renderStartScreen();
    const [clip, picture] = sectionCards('Start here');
    const videoOf = (button: HTMLElement) =>
      cardOf(button).querySelector('video');
    expect(videoOf(clip)).toBeNull();

    fireEvent.mouseEnter(clip);
    await waitFor(() =>
      expect(videoOf(clip)).toHaveAttribute('src', 'https://cdn.test/clip.mp4'),
    );
    fireEvent.mouseLeave(clip);
    expect(videoOf(clip)).toBeNull();

    fireEvent.mouseEnter(picture);
    expect(videoOf(picture)).toBeNull();
  });

  it('keeps the picture when its video cannot play', async () => {
    mocks.media.outputs = [
      {
        aspectRatio: '9 / 16',
        id: 'gone',
        pictureUrl: 'https://cdn.test/gone.webp',
        prompt: 'Gone',
        videoUrl: 'https://cdn.test/gone.mp4',
      },
    ];
    renderStartScreen();
    const [card] = sectionCards('Start here');
    fireEvent.mouseEnter(card);
    const video = await waitFor(() => {
      const element = cardOf(card).querySelector('video');
      expect(element).not.toBeNull();
      return element as HTMLVideoElement;
    });
    fireEvent.error(video);

    expect(cardOf(card).querySelector('video')).toBeNull();
    expect(cardOf(card).querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.test/gone.webp',
    );
  });

  it('loads in the shape of the result and holds Techniques back until then', () => {
    mocks.techniques = [
      {
        aspectRatio: '4 / 5',
        pictureUrl: 'https://cdn.test/batch.webp',
        template: template('weekly-batch'),
      },
    ];
    mocks.media.isLoading = true;
    const { rerender } = render(<StartScreen />);
    const loading = tileShapes('Start here');
    expect(
      screen.queryByRole('heading', { name: 'Techniques' }),
    ).not.toBeInTheDocument();

    mocks.media = { ...mocks.media, isLoading: false };
    rerender(<StartScreen />);

    expect(tileShapes('Start here')).toEqual(loading);
    expect(screen.getByRole('heading', { name: 'Techniques' })).toBeVisible();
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
        aspectRatio: '1200 / 675',
        pictureUrl: 'https://cdn.test/batch.webp',
        template: template('weekly-batch', { name: 'Weekly batch' }),
      },
    ];
    const onSend = renderStartScreen();

    const [card] = sectionCards('Techniques');
    expect(cardOf(card).querySelector('img')).toHaveAttribute(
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

  it('puts curated templates first and keeps twelve', () => {
    const picked = pickTechniques([
      template('a', image('a')),
      template('b', { ...image('b'), featuredRank: 2 }),
      template('c', { ...image('c'), featuredRank: 1 }),
      ...[...'defghijklmn'].map((id) => template(id, image(id))),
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
      'i',
      'j',
      'k',
      'l',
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
      ]).map(({ pictureUrl, template: { id }, videoUrl }) => [
        id,
        pictureUrl,
        videoUrl,
      ]),
    ).toEqual([
      ['poster', 'https://cdn.test/poster.webp', 'https://cdn.test/clip.mp4'],
    ]);
  });
});

describe('pickCatalogTechniques', () => {
  it('puts the catalog’s showcase workflows first, each with a picture', () => {
    const picked = pickCatalogTechniques(WORKFLOW_CATALOG_DATA);
    const catalogKeys = new Set(WORKFLOW_CATALOG_DATA.map(({ key }) => key));
    const showcase = SHOWCASE_WORKFLOW_TEMPLATE_IDS.filter((id) =>
      catalogKeys.has(id),
    );

    expect(picked).toHaveLength(12);
    expect(
      picked.slice(0, showcase.length).map(({ template: { id } }) => id),
    ).toEqual(showcase);
    for (const { aspectRatio, pictureUrl, template: shown } of picked) {
      expect(aspectRatio).toMatch(/^\d+ \/ \d+$/);
      expect(pictureUrl).toMatch(/^https:/);
      expect(shown.name).toBeTruthy();
    }
  });
});
