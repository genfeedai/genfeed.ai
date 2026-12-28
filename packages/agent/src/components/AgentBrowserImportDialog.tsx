'use client';

import { getDesktopBrowser } from '@genfeedai/agent/hooks/use-desktop-browser';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  DesktopBrowserImportResult,
  DesktopBrowserSiteKey,
  IDesktopBrowserImportRequest,
  IDesktopBrowserImportSource,
} from '@genfeedai/contracts/desktop';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

export const BROWSER_SITE_NAMES: Record<DesktopBrowserSiteKey, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  pinterest: 'Pinterest',
  reddit: 'Reddit',
  threads: 'Threads',
  tiktok: 'TikTok',
  x: 'X',
  youtube: 'YouTube',
};

interface AgentBrowserImportDialogProps {
  onClose: () => void;
  /** Null while they are being looked up. */
  sources: IDesktopBrowserImportSource[] | null;
}

/** Brings the social logins of another browser on this computer over. */
export function AgentBrowserImportDialog({
  onClose,
  sources,
}: AgentBrowserImportDialogProps): ReactElement {
  const translate = useTranslations('agent.browser.import');
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [result, setResult] = useState<DesktopBrowserImportResult | null>(null);

  const importFrom = async (
    key: string,
    request: IDesktopBrowserImportRequest,
  ): Promise<void> => {
    const browser = getDesktopBrowser();
    if (!browser) return;
    setPendingKey(key);
    setResult(null);
    try {
      setResult(await browser.importLogins(request));
    } catch {
      setResult({ reason: 'read-failed', status: 'failed' });
    } finally {
      setPendingKey(null);
    }
  };

  const rows = (sources ?? []).flatMap((source) =>
    source.profiles.map((profile) => ({
      key: `${source.id}:${profile.directory}`,
      label:
        source.profiles.length > 1
          ? `${source.name} · ${profile.name}`
          : source.name,
      request: { profileDirectory: profile.directory, sourceId: source.id },
    })),
  );

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && onClose()} open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            {sources === null ? (
              <p className="text-sm text-muted-foreground">
                {translate('loading')}
              </p>
            ) : rows.length === 0 ? (
              <InlineMessage tone="warning">{translate('none')}</InlineMessage>
            ) : (
              <ul className="divide-y divide-border/50">
                {rows.map((row) => (
                  <li
                    className="flex items-center justify-between gap-3 py-2.5"
                    key={row.key}
                  >
                    <span className="min-w-0 truncate text-sm font-medium text-foreground">
                      {row.label}
                    </span>
                    <Button
                      ariaLabel={translate('actionFrom', { name: row.label })}
                      isDisabled={pendingKey !== null}
                      isLoading={pendingKey === row.key}
                      onClick={() => void importFrom(row.key, row.request)}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                    >
                      {translate('action')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              {translate('keychainNote')}
            </p>
            {result?.status === 'failed' ? (
              <InlineMessage tone="error">
                {translate(`failed.${result.reason}`)}
              </InlineMessage>
            ) : null}
            {result?.status === 'imported' ? (
              <InlineMessage
                tone={result.signedInSites.length ? 'success' : 'warning'}
              >
                {result.signedInSites.length
                  ? translate('done', {
                      sites: result.signedInSites
                        .map((site) => BROWSER_SITE_NAMES[site])
                        .join(', '),
                    })
                  : translate('noLogins')}
              </InlineMessage>
            ) : null}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
