'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { ButtonGroup } from '@ui/primitives/button-group';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import {
  SHELL_CHROME_FOCUS_CLASS,
  TOPBAR_ICON_BUTTON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import { ChevronDown, Download, Terminal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import AppsMenuCliRow from '@/components/shell/apps-menu/AppsMenuCliRow';
import AppsMenuConnectorRow from '@/components/shell/apps-menu/AppsMenuConnectorRow';
import { useConnectorsModalHref } from '@/features/connectors/modal/use-connectors-modal';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { useIsMacBrowser } from '@/hooks/ui/use-is-mac-browser/use-is-mac-browser';
import { getDesktopBridge } from '@/lib/desktop/runtime';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import type { TopbarAppsMenuProps } from '@/props/ui/app-rail.props';

/**
 * The one topbar place to get Genfeed outside the browser. On a Mac browser it
 * is a split button: Download for Mac in one click, and a caret menu with the
 * CLI and the MCP connector. Elsewhere, and inside Desktop (which does not
 * offer itself), it is one "Get the CLI" button that opens the same menu with
 * the install command showing. The Apps page lives in the rail's More menu.
 */
export default function TopbarAppsMenu({ orgSlug }: TopbarAppsMenuProps) {
  const translate = useTranslations('common.appsMenu');
  const { orgSlug: resolvedOrgSlug } = useOrgUrl();
  const connectorsHref = useConnectorsModalHref();
  const isMacBrowser = useIsMacBrowser();
  const isDesktopClient = useIsDesktopClient();
  const [isOpen, setIsOpen] = useState(false);
  const [isCliInstalled, setIsCliInstalled] = useState(false);

  // use-effect-audit: ignore checks Electron main for an already-installed Genfeed CLI
  useEffect(() => {
    if (!isDesktopClient) {
      setIsCliInstalled(false);
      return;
    }

    const detect = getDesktopBridge()?.app?.detectEditingTools;
    if (typeof detect !== 'function') {
      return;
    }

    let cancelled = false;
    void detect()
      .then((readiness) => {
        if (cancelled) {
          return;
        }
        const cli = readiness.tools.find((tool) => tool.key === 'genfeed-cli');
        setIsCliInstalled(Boolean(cli && cli.status !== 'missing'));
      })
      .catch(() => {
        // Keep the button visible if local detection fails.
      });

    return () => {
      cancelled = true;
    };
  }, [isDesktopClient]);

  const effectiveOrgSlug = orgSlug ?? resolvedOrgSlug;
  const offersDesktop = isMacBrowser && !isDesktopClient;

  if (isDesktopClient && isCliInstalled) {
    return null;
  }

  const connectHref = effectiveOrgSlug ? connectorsHref('agents') : null;
  const close = () => setIsOpen(false);
  const variant = isOpen ? ButtonVariant.SECONDARY : ButtonVariant.GHOST;

  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <ButtonGroup className="w-auto shrink-0" data-testid="topbar-apps">
        {offersDesktop ? (
          <Button
            asChild
            className={SHELL_CHROME_FOCUS_CLASS}
            size={ButtonSize.SM}
            textTransform="none"
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <a
              aria-label={translate('desktop.downloadForMac')}
              data-testid="topbar-desktop-download"
              href={DESKTOP_DOWNLOAD_URL}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Download aria-hidden="true" className="size-4" />
              <span className="max-lg:hidden">
                {translate('desktop.downloadForMac')}
              </span>
            </a>
          </Button>
        ) : null}
        <PopoverTrigger asChild>
          {offersDesktop ? (
            <Button
              ariaLabel={translate('trigger')}
              className={cn(TOPBAR_ICON_BUTTON_CLASS, SHELL_CHROME_FOCUS_CLASS)}
              data-testid="topbar-apps-menu"
              size={ButtonSize.ICON}
              tooltip={translate('trigger')}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <ChevronDown aria-hidden="true" className="size-4" />
            </Button>
          ) : (
            <Button
              ariaLabel={translate('cli.get')}
              className={cn('shrink-0', SHELL_CHROME_FOCUS_CLASS)}
              data-testid="topbar-apps-menu"
              size={ButtonSize.SM}
              textTransform="none"
              variant={variant}
              withWrapper={false}
            >
              <Terminal aria-hidden="true" className="size-4" />
              <span className="max-lg:hidden">{translate('cli.get')}</span>
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </Button>
          )}
        </PopoverTrigger>
      </ButtonGroup>
      <PopoverContent
        align="end"
        className="w-[min(24rem,calc(100vw-1rem))] p-0"
        data-testid="apps-menu"
      >
        <div className="divide-y divide-border">
          <AppsMenuCliRow isDefaultOpen={!offersDesktop} />
          <AppsMenuConnectorRow connectHref={connectHref} onNavigate={close} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
