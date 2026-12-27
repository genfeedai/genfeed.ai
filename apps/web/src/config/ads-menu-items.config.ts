import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { ChartColumn, Images, Lightbulb, Megaphone, Plug } from 'lucide-react';

export const ADS_MENU_ITEMS: MenuItemConfig[] = [
  {
    label: 'Overview',
    href: APP_ROUTES.ADS.OVERVIEW,
    outline: ChartColumn,
    solid: ChartColumn,
  },
  {
    label: 'Campaigns',
    href: APP_ROUTES.ADS.CAMPAIGNS,
    // The new-ad form opens from the campaigns and has no menu item.
    matchPaths: [APP_ROUTES.ADS.CAMPAIGNS, APP_ROUTES.ADS.CREATE],
    outline: Megaphone,
    solid: Megaphone,
  },
  {
    label: 'Creatives',
    href: APP_ROUTES.ADS.CREATIVES,
    outline: Images,
    solid: Images,
  },
  {
    label: 'Recommendations',
    href: APP_ROUTES.ADS.RECOMMENDATIONS,
    outline: Lightbulb,
    solid: Lightbulb,
  },
  {
    label: 'Accounts',
    href: APP_ROUTES.ADS.ACCOUNTS,
    outline: Plug,
    solid: Plug,
  },
].map((item) => ({ matchPaths: [item.href], ...item, group: '' }));
