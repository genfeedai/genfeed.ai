import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import {
  Bot,
  Gauge,
  History,
  RefreshCw,
  Waypoints,
  Workflow,
} from 'lucide-react';

/**
 * Automation module nav — flat under the Automation app chrome (same shape as
 * Studio / Publishing / Workspace). Overview, workflows, runs, scheduled,
 * agents and programs are sibling rows; Scheduled lists everything that runs on
 * a cadence, while one agent's own schedule and autonomy live on the agent.
 *
 * Outreach / reply drip / author replies live in Messages.
 * Marketer multi-platform content Campaigns belong in Publishing (P1).
 *
 * Icons: one unique lucide glyph per row. Measurement lives in Analytics —
 * no Automation Analytics clone.
 */
export const AUTOMATION_MENU_ITEMS: MenuItemConfig[] = [
  {
    group: '',
    href: APP_ROUTES.AUTOMATION.OVERVIEW,
    label: 'Overview',
    matchPaths: [APP_ROUTES.AUTOMATION.ROOT, APP_ROUTES.AUTOMATION.OVERVIEW],
    outline: Gauge,
    solid: Gauge,
  },
  {
    group: '',
    href: APP_ROUTES.AUTOMATION.WORKFLOWS,
    label: 'Workflows',
    matchPaths: [
      APP_ROUTES.AUTOMATION.WORKFLOWS,
      APP_ROUTES.AUTOMATION.WORKFLOWS_NEW,
    ],
    outline: Workflow,
    solid: Workflow,
  },
  {
    group: '',
    href: APP_ROUTES.AUTOMATION.RUNS,
    label: 'Runs',
    matchPaths: [
      APP_ROUTES.AUTOMATION.RUNS,
      APP_ROUTES.AUTOMATION.CONTENT_RUNS,
    ],
    outline: History,
    solid: History,
  },
  {
    group: '',
    href: APP_ROUTES.AUTOMATION.SCHEDULED,
    label: 'Scheduled',
    matchPaths: [APP_ROUTES.AUTOMATION.SCHEDULED],
    outline: RefreshCw,
    solid: RefreshCw,
  },
  {
    group: '',
    href: APP_ROUTES.AUTOMATION.AGENTS,
    label: 'Agents',
    matchPaths: [APP_ROUTES.AUTOMATION.AGENTS],
    outline: Bot,
    solid: Bot,
  },
  {
    group: '',
    href: APP_ROUTES.AUTOMATION.CAMPAIGNS,
    label: 'Programs',
    matchPaths: [
      APP_ROUTES.AUTOMATION.CAMPAIGNS,
      APP_ROUTES.AUTOMATION.CAMPAIGNS_NEW,
    ],
    outline: Waypoints,
    solid: Waypoints,
  },
];
