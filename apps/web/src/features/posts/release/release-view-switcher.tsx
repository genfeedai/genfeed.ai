'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { ClipboardService } from '@services/core/clipboard.service';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Eye,
  Link2,
  MoreHorizontal,
  SlidersHorizontal,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import SidebarViewSwitcher from '@/features/posts/components/sidebar-view-switcher/SidebarViewSwitcher';
import type {
  ReleaseDrawerView,
  ReleaseViewSwitcherProps,
} from '@/features/posts/props/release-drawer.props';

const PRIMARY_VIEWS = [
  { icon: Eye, id: 'preview' },
  { icon: SlidersHorizontal, id: 'details' },
  { icon: BarChart3, id: 'analytics' },
] as const satisfies readonly { icon: typeof Eye; id: ReleaseDrawerView }[];

/**
 * The release panel's views in the sidebar header. Rarer views and actions sit behind the "..." menu. There is no tab
 * strip; the panel header's toggle closes the panel.
 */
export default function ReleaseViewSwitcher({
  activeView,
  editorHref,
  onViewChange,
}: ReleaseViewSwitcherProps): React.JSX.Element {
  const translate = useTranslations('pages.publishing.release');
  const [isLinkCopied, setIsLinkCopied] = useState(false);

  async function copyLink() {
    setIsLinkCopied(
      await ClipboardService.getInstance().copyToClipboard(
        window.location.href,
        { isSilent: true },
      ),
    );
  }

  return (
    <SidebarViewSwitcher
      activeView={activeView}
      ariaLabel={translate('views.label')}
      onViewChange={onViewChange}
      testId="release-view-switcher"
      views={PRIMARY_VIEWS.map(({ icon, id }) => ({
        icon,
        id,
        label: translate(`views.${id}`),
      }))}
    >
      {editorHref ? (
        <Button
          asChild
          className="ml-1"
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
        >
          <Link data-testid="release-open-post" href={editorHref}>
            {translate('openPost')}
            <ArrowUpRight className="size-3.5" />
          </Link>
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/* ui-guard-allow:selection-button -- shows the History view open, like the icon buttons beside it */}
          <Button
            ariaLabel={translate('views.more')}
            className={cn('size-8', SHELL_CHROME_FOCUS_CLASS)}
            size={ButtonSize.ICON}
            tooltip={translate('views.more')}
            variant={
              activeView === 'history'
                ? ButtonVariant.SECONDARY
                : ButtonVariant.GHOST
            }
            withWrapper={false}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onViewChange('history')}>
            <Activity className="size-4" />
            {translate('views.history')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              void copyLink();
            }}
          >
            <Link2 className="size-4" />
            {isLinkCopied
              ? translate('views.linkCopied')
              : translate('views.copyLink')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarViewSwitcher>
  );
}
