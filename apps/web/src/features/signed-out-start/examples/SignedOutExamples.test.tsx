import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@ui/primitives/tooltip';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignedOutExamplePost } from '../props/signed-out-examples.props';
import { SignedOutThreadContext } from '../signed-out-thread.context';
import SignedOutAnalytics from './SignedOutAnalytics';
import SignedOutLibrary from './SignedOutLibrary';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({
      dateTime: (date: Date, options: Intl.DateTimeFormatOptions) =>
        date.toLocaleDateString('en-US', options),
    }),
    useTranslations: translateFromCatalog,
  };
});

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push }),
}));

const onSend = vi.fn();

function show(page: ReactNode) {
  return render(
    <TooltipProvider>
      <SignedOutThreadContext
        value={{ messages: [], onDraftChange: vi.fn(), onSend }}
      >
        {page}
      </SignedOutThreadContext>
    </TooltipProvider>,
  );
}

function post(overrides: Partial<SignedOutExamplePost>): SignedOutExamplePost {
  return {
    comments: 0,
    href: 'https://genfeed.ai/@genfeedai/posts/reel',
    id: 'reel',
    likes: 0,
    media: {
      height: 1920,
      isVideo: true,
      url: 'https://cdn.genfeed.ai/reel.mp4',
      width: 1080,
    },
    platforms: ['instagram'],
    publishedAt: '2026-12-23T13:29:17.693Z',
    title: 'Padel reel',
    views: null,
    ...overrides,
  };
}

const TEXT_ONLY = post({ id: 'text', media: undefined, title: 'Just words' });

beforeEach(() => {
  onSend.mockReset();
  push.mockReset();
});

describe('SignedOutLibrary', () => {
  it('shows a reel in its own tall frame, linked to its public page', () => {
    const { container } = show(
      <SignedOutLibrary posts={[post({}), TEXT_ONLY]} />,
    );

    expect(
      screen.getByRole('heading', { name: "From Genfeed's own library" }),
    ).toBeVisible();
    const link = screen.getByRole('link', { name: /Padel reel/ });
    expect(link).toHaveAttribute(
      'href',
      'https://genfeed.ai/@genfeedai/posts/reel',
    );
    expect(link).toHaveTextContent('Dec 23');
    const frame = container.querySelector<HTMLElement>(
      '[style*="aspect-ratio"]',
    );
    expect(Number.parseFloat(frame?.style.aspectRatio ?? '')).toBeCloseTo(
      9 / 16,
    );
    expect(screen.queryByText('Just words')).toBeNull();
  });

  it('sends a picked suggestion to the thread, which keeps it for sign-in', async () => {
    show(<SignedOutLibrary posts={[post({})]} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Turn one idea into a carousel' }),
    );

    expect(onSend).toHaveBeenCalledWith('Turn one idea into a carousel');
    expect(push).toHaveBeenCalledWith('/login/start');
  });

  it('says so when there is nothing to show', () => {
    show(<SignedOutLibrary posts={[]} />);

    expect(screen.getByText('No examples to show right now')).toBeVisible();
  });
});

describe('SignedOutAnalytics', () => {
  it('ranks posts by reactions and leaves out numbers nobody reports', () => {
    show(
      <SignedOutAnalytics
        analytics={{
          platforms: [
            {
              engagements: 19,
              followers: null,
              platform: 'instagram',
              posts: 4,
              views: 1600,
            },
          ],
          totals: { engagements: 83, followers: null, views: 3400 },
        }}
        posts={[
          post({ id: 'low', likes: 1, title: 'Second' }),
          post({ comments: 2, id: 'high', likes: 9, title: 'First' }),
        ]}
      />,
    );

    expect(screen.getByText('3.4k')).toBeVisible();
    expect(screen.getByText('83')).toBeVisible();
    expect(screen.queryByText('Followers')).toBeNull();
    const ranked = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(ranked[0]).toHaveTextContent('#1');
    expect(ranked[0]).toHaveTextContent('First');
    expect(ranked[1]).toHaveTextContent('Second');
  });

  it('shows no numbers at all when none can be read', () => {
    show(<SignedOutAnalytics analytics={null} posts={[]} />);

    expect(screen.getByText('No examples to show right now')).toBeVisible();
    expect(screen.queryByText('Views')).toBeNull();
  });
});
