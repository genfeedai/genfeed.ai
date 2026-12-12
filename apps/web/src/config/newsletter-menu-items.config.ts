import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { ChartColumn, FileText, PenLine, Settings2, Users } from 'lucide-react';

export const NEWSLETTER_MENU_ITEMS: MenuItemConfig[] = [
  {
    label: 'Issues',
    href: APP_ROUTES.NEWSLETTER.ISSUES,
    outline: FileText,
    solid: FileText,
  },
  {
    label: 'Write',
    href: APP_ROUTES.NEWSLETTER.WRITE,
    outline: PenLine,
    solid: PenLine,
  },
  {
    label: 'Subscribers',
    href: APP_ROUTES.NEWSLETTER.SUBSCRIBERS,
    outline: Users,
    solid: Users,
  },
  {
    label: 'Analytics',
    href: APP_ROUTES.NEWSLETTER.ANALYTICS,
    outline: ChartColumn,
    solid: ChartColumn,
  },
  {
    label: 'Settings',
    href: APP_ROUTES.NEWSLETTER.SETTINGS,
    outline: Settings2,
    solid: Settings2,
  },
].map((item) => ({ ...item, group: '', matchPaths: [item.href] }));
