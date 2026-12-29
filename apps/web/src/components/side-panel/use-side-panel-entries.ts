'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import type {
  SidePanelBlockedReason,
  SidePanelEntry,
} from '@genfeedai/props/ui/side-panel.props';
import {
  AtSign,
  Bell,
  Columns3,
  FileText,
  Image,
  MessageSquare,
  Workflow,
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useMemo } from 'react';
import { useOrganizationAppAvailability } from '@/components/shell/use-available-rail-apps';
import { useCanReadBrandData } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import { isAgentDockRoute } from '@/lib/workspace-shell/agent-dock-routes';

const NO_ENTRIES: readonly SidePanelEntry[] = [];

/**
 * What the side panel can open, in the order of its list. An entry that cannot
 * be used says why, and its tab stays away until it can.
 */
export function useSidePanelEntries(
  isEnabled: boolean,
): readonly SidePanelEntry[] {
  const { brandId } = useBrand();
  const { appIds, isPending } = useOrganizationAppAvailability();
  const canReadBrandData = useCanReadBrandData();
  const isChatOnPage = !isAgentDockRoute(
    normalizeProtectedPathname(usePathname() ?? ''),
  );

  return useMemo(() => {
    if (!isEnabled) {
      return NO_ENTRIES;
    }

    const brandReason = (appId: string): SidePanelBlockedReason | null => {
      if (isPending) {
        return 'loading';
      }
      if (!canReadBrandData) {
        return 'noPermission';
      }
      if (!appIds.has(appId)) {
        return 'switchedOff';
      }
      return brandId ? null : 'needsBrand';
    };
    const libraryReason = brandReason('library');

    return [
      {
        blockedReason: isChatOnPage ? 'onThisPage' : null,
        icon: MessageSquare,
        id: 'chat',
        letter: 'C',
      },
      { blockedReason: libraryReason, icon: Image, id: 'assets', letter: 'A' },
      {
        blockedReason: libraryReason,
        icon: AtSign,
        id: 'references',
        letter: 'R',
      },
      {
        blockedReason: brandReason('publishing'),
        icon: FileText,
        id: 'post',
        letter: 'P',
      },
      {
        blockedReason: brandReason('storyboard'),
        icon: Columns3,
        id: 'storyboard',
        letter: 'S',
      },
      {
        blockedReason: brandReason('automation'),
        icon: Workflow,
        id: 'workflow-runs',
        letter: 'W',
      },
      { blockedReason: null, icon: Bell, id: 'notifications', letter: 'N' },
    ];
  }, [appIds, brandId, canReadBrandData, isChatOnPage, isEnabled, isPending]);
}
