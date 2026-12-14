import '@testing-library/jest-dom/vitest';
import { SocialSourcePlatform, SocialSourceType } from '@genfeedai/contracts';
import type { ISocialSource } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import DeskSourcesMenu from './desk-sources-menu';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@/features/trends/following/FollowSourceModal', () => ({
  default: () => null,
}));

function source(overrides: Partial<ISocialSource>): ISocialSource {
  return {
    handle: 'openai',
    id: 'source-1',
    platform: SocialSourcePlatform.TWITTER,
    sourceType: SocialSourceType.ACCOUNT,
    ...overrides,
  } as ISocialSource;
}

describe('DeskSourcesMenu', () => {
  it('shows an X List and a search by name and an account by its handle', async () => {
    const user = userEvent.setup();
    render(
      <DeskSourcesMenu
        brandId="brand-1"
        onSourcesChanged={vi.fn()}
        sources={[
          source({}),
          source({
            displayName: 'AI founders',
            handle: '1234567890',
            id: 'source-2',
            sourceType: SocialSourceType.LIST,
          }),
          source({
            displayName: 'ai video',
            handle: 'ai video',
            id: 'source-3',
            platform: SocialSourcePlatform.THREADS,
            sourceType: SocialSourceType.SEARCH,
          }),
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Sources' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Manage sources' }),
    );

    expect(await screen.findByText('AI founders')).toBeInTheDocument();
    expect(screen.getByText('List')).toBeInTheDocument();
    expect(screen.getByText('ai video')).toBeInTheDocument();
    expect(screen.getByText('Search')).toBeInTheDocument();
    expect(screen.getByText('@openai')).toBeInTheDocument();
    expect(screen.queryByText('@1234567890')).not.toBeInTheDocument();
  });
});
