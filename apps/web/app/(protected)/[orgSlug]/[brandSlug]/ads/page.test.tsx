import { expect, it, vi } from 'vitest';
import CampaignsPage, {
  generateMetadata as campaignsMetadata,
} from './campaigns/page';
import Page, { generateMetadata } from './page';

vi.mock('@/features/ads/AdsCampaignsPage', () => ({ default: () => null }));
vi.mock('@/features/ads/AdsScope', () => ({ default: () => null }));

it('opens Campaigns, title included, at the Ads address', () => {
  expect(Page).toBe(CampaignsPage);
  expect(generateMetadata).toBe(campaignsMetadata);
});
