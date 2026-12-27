import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { ChartColumn, Images, Megaphone } from 'lucide-react';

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
    outline: Megaphone,
    solid: Megaphone,
  },
  {
    label: 'Creatives',
    href: APP_ROUTES.ADS.CREATIVES,
    outline: Images,
    solid: Images,
  },
].map((item) => ({ ...item, group: '', matchPaths: [item.href] }));
