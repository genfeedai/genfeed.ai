import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { Megaphone } from 'lucide-react';

export const ADS_MENU_ITEMS: MenuItemConfig[] = [
  {
    label: 'Campaigns',
    href: APP_ROUTES.ADS.CAMPAIGNS,
    outline: Megaphone,
    solid: Megaphone,
  },
].map((item) => ({ ...item, group: '', matchPaths: [item.href] }));
