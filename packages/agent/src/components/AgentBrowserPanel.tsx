'use client';

import {
  AgentBrowserImportDialog,
  BROWSER_SITE_NAMES,
} from '@genfeedai/agent/components/AgentBrowserImportDialog';
import { AgentBrowserViewport } from '@genfeedai/agent/components/AgentBrowserViewport';
import {
  getDesktopBrowser,
  useDesktopBrowserState,
} from '@genfeedai/agent/hooks/use-desktop-browser';
import {
  useDesktopBrowserPanelStore,
  useIsDesktopBrowserOpen,
} from '@genfeedai/agent/stores/desktop-browser-panel.store';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  IDesktopBrowserBridge,
  IDesktopBrowserImportSource,
} from '@genfeedai/contracts/desktop';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { StatusDot } from '@ui/primitives/status-dot';
import {
  ArrowLeft,
  ArrowRight,
  LogIn,
  LogOut,
  RotateCw,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useState,
} from 'react';

interface ToolbarButtonProps {
  icon: ReactNode;
  isDisabled?: boolean;
  label: string;
  onClick: () => void;
}

function ToolbarButton({
  icon,
  isDisabled,
  label,
  onClick,
}: ToolbarButtonProps): ReactElement {
  return (
    <Button
      ariaLabel={label}
      icon={icon}
      isDisabled={isDisabled}
      onClick={onClick}
      size={ButtonSize.SM}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    />
  );
}

/**
 * The browser beside the conversation: the user browses here and watches the
 * agent do the same. It opens by itself when an agent of this conversation
 * starts using it.
 */
export function AgentBrowserPanel({
  threadId,
}: {
  threadId?: string;
}): ReactElement | null {
  const browser = getDesktopBrowser();
  const isOpen = useIsDesktopBrowserOpen(threadId);
  const setIsOpen = useDesktopBrowserPanelStore((store) => store.setIsOpen);
  const state = useDesktopBrowserState();

  if (!browser || !isOpen) return null;
  return (
    <OpenBrowserPanel
      browser={browser}
      onClose={() => setIsOpen(false)}
      state={state}
    />
  );
}

function OpenBrowserPanel({
  browser,
  onClose,
  state,
}: {
  browser: IDesktopBrowserBridge;
  onClose: () => void;
  state: ReturnType<typeof useDesktopBrowserState>;
}): ReactElement {
  const translate = useTranslations('agent.browser');
  /** What is being typed; null shows the address of the open page. */
  const [draftAddress, setDraftAddress] = useState<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  /** The browsers installed here; null while Electron main looks. */
  const [importSources, setImportSources] = useState<
    IDesktopBrowserImportSource[] | null
  >(null);

  const attempt = (action: () => Promise<unknown>): void => {
    setHasFailed(false);
    void action().catch(() => setHasFailed(true));
  };
  const submitAddress = (event: FormEvent): void => {
    event.preventDefault();
    const address = draftAddress?.trim();
    if (!address) return;
    attempt(async () => {
      await browser.navigate(address);
      setDraftAddress(null);
    });
  };
  const openImport = (): void => {
    setImportSources(null);
    setIsImporting(true);
    void browser
      .listImportSources()
      .catch(() => [])
      .then(setImportSources);
  };
  const signedInSites = state?.signedInSites ?? [];

  return (
    <section
      aria-label={translate('title')}
      className="flex w-[45%] min-w-0 shrink-0 flex-col border-l border-border bg-background"
      data-testid="agent-browser-panel"
    >
      <div className="flex min-h-10 items-center gap-1 border-b border-border px-1.5 py-1">
        <ToolbarButton
          icon={<ArrowLeft className="size-4" />}
          isDisabled={!state?.canGoBack}
          label={translate('back')}
          onClick={() => attempt(browser.goBack)}
        />
        <ToolbarButton
          icon={<ArrowRight className="size-4" />}
          isDisabled={!state?.canGoForward}
          label={translate('forward')}
          onClick={() => attempt(browser.goForward)}
        />
        <ToolbarButton
          icon={<RotateCw className="size-4" />}
          isDisabled={!state?.url}
          label={translate('reload')}
          onClick={() => attempt(browser.reload)}
        />
        <Form className="min-w-0 flex-1" onSubmit={submitAddress}>
          <Input
            aria-label={translate('address')}
            autoComplete="off"
            name="browser-address"
            onBlur={() => setDraftAddress(null)}
            onChange={(event) => setDraftAddress(event.target.value)}
            placeholder={translate('addressPlaceholder')}
            spellCheck={false}
            value={draftAddress ?? state?.url ?? ''}
          />
        </Form>
        <ToolbarButton
          icon={<X className="size-4" />}
          label={translate('hide')}
          onClick={onClose}
        />
      </div>
      <div className="flex min-h-9 items-center gap-2 border-b border-border px-3 py-1 text-xs text-muted-foreground">
        {state?.agentThreadId ? <StatusDot tone="success" /> : null}
        <InlineMessage className="min-w-0 flex-1 truncate" size="xs">
          {state?.agentThreadId
            ? translate('agentActive')
            : signedInSites.length
              ? translate('signedIn', {
                  sites: signedInSites
                    .map((site) => BROWSER_SITE_NAMES[site])
                    .join(', '),
                })
              : translate('signedOut')}
        </InlineMessage>
        <Button
          icon={<LogIn className="size-3.5" />}
          onClick={openImport}
          size={ButtonSize.SM}
          variant={
            signedInSites.length ? ButtonVariant.GHOST : ButtonVariant.SECONDARY
          }
          withWrapper={false}
        >
          {translate('importLogins')}
        </Button>
        {signedInSites.length ? (
          <ToolbarButton
            icon={<LogOut className="size-3.5" />}
            label={translate('clearLogins')}
            onClick={() => attempt(browser.clearLogins)}
          />
        ) : null}
      </div>
      {hasFailed ? (
        <InlineMessage size="xs" tone="error">
          {translate('failed')}
        </InlineMessage>
      ) : null}
      <AgentBrowserViewport />
      {isImporting ? (
        <AgentBrowserImportDialog
          onClose={() => setIsImporting(false)}
          sources={importSources}
        />
      ) : null}
    </section>
  );
}
