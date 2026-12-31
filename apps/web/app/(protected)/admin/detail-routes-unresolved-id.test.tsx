/* @vitest-environment jsdom */

import IngredientDetailRoute from '@app/(protected)/admin/content/ingredients/[id]/IngredientDetailRoute';
import PostDetailRoute from '@app/(protected)/admin/content/posts/[id]/PostDetailRoute';
import TemplateDetailRoute from '@app/(protected)/admin/content/templates/[id]/TemplateDetailRoute';
import BrandDetailRoute from '@app/(protected)/admin/customers/brands/[id]/BrandDetailRoute';
import AdminAnalyticsBrandPlatformDetailRoute from '@app/(protected)/admin/customers/brands/[id]/platforms/[platform]/AdminAnalyticsBrandPlatformDetailRoute';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const navigation = vi.hoisted(() => ({
  params: {} as Record<string, string>,
}));
const openedIds = vi.hoisted((): string[] => []);
const openRecord = vi.hoisted(() => (id: string) => {
  openedIds.push(id);
  return <p>Opened {id}</p>;
});

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  useParams: () => navigation.params,
  useSearchParams: () => new URLSearchParams('type=image'),
}));
vi.mock('@/features/ingredients/detail/ingredient-detail', () => ({
  default: ({ id }: { id: string }) => openRecord(id),
}));
vi.mock('@/features/posts/detail/post-detail', () => ({
  default: ({ postId }: { postId: string }) => openRecord(postId),
}));
vi.mock('@protected/content/templates/[id]/template-detail', () => ({
  default: ({ templateId }: { templateId: string }) => openRecord(templateId),
}));
vi.mock('@/features/analytics/brand-overview/analytics-brand-overview', () => ({
  default: ({ brandId }: { brandId: string }) => openRecord(brandId),
}));
vi.mock(
  '@/features/analytics/platform-detail/analytics-platform-detail',
  () => ({
    default: ({ brandId }: { brandId: string }) => openRecord(brandId),
  }),
);

describe('admin detail routes in the prerendered shell', () => {
  beforeEach(() => {
    openedIds.length = 0;
  });

  it.each([
    ['ingredient', IngredientDetailRoute],
    ['post', PostDetailRoute],
    ['template', TemplateDetailRoute],
    ['brand', BrandDetailRoute],
    ['brand platform', AdminAnalyticsBrandPlatformDetailRoute],
  ])('opens no %s until its id is known', (_name, Route) => {
    navigation.params = {
      id: '%%drp:id:a1b2%%',
      platform: '%%drp:platform:a1b2%%',
    };
    const { rerender } = render(<Route />);

    expect(screen.getByTestId('workspace-page-pending')).toBeInTheDocument();
    expect(openedIds).toEqual([]);

    navigation.params = { id: 'record1', platform: 'instagram' };
    rerender(<Route />);

    expect(screen.getByText('Opened record1')).toBeInTheDocument();
    expect(openedIds).toEqual(['record1']);
  });
});
