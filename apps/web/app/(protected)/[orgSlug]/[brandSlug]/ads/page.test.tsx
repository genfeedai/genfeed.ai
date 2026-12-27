import { expect, it, vi } from 'vitest';
import OverviewPage, {
  generateMetadata as overviewMetadata,
} from './overview/page';
import Page, { generateMetadata } from './page';

vi.mock('@/features/ads/AdsOverviewPage', () => ({ default: () => null }));
vi.mock('@/features/ads/AdsScope', () => ({ default: () => null }));

it('opens Overview, title included, at the Ads address', () => {
  expect(Page).toBe(OverviewPage);
  expect(generateMetadata).toBe(overviewMetadata);
});
