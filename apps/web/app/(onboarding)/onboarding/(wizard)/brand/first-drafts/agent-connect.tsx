'use client';

import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import { getConnectorsLandingPath } from '@genfeedai/contracts/constants';
import {
  buildConnectOnboardingPrompt,
  buildGenfeedAgentSetupPrompt,
} from '@genfeedai/helpers/integrations/connect-genfeed.helper';
import {
  CONNECT_CLIENTS,
  type ConnectClientEntry,
  type ConnectClientTabId,
} from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';
import {
  buildConnectSetupGuide,
  type ConnectSetupGuide as ConnectSetupGuideData,
} from '@genfeedai/helpers/integrations/connect-genfeed-setup-guide.helper';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { useThemeLogo } from '@hooks/ui/use-theme-logo/use-theme-logo';
import { EnvironmentService } from '@services/core/environment.service';
import { CopyButton } from '@ui/buttons/CopyButton';
import Card from '@ui/card/Card';
import ConnectSetupGuide from '@ui/feedback/connect-setup-guide/ConnectSetupGuide';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { InlineMessage } from '@ui/primitives/inline-message';
import { ExternalLink } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { FirstDraftsAgentConnectProps } from '@/features/onboarding/props/first-drafts.props';
import AgentClientMark from './agent-client-mark';
import StepHeader from './step-header';

/**
 * Where the button opens the agent. A client with no web page to open (a
 * desktop or terminal agent) only gets the prompt copied.
 */
const OPEN_URLS: Partial<Record<ConnectClientTabId, string>> = {
  claude: 'https://claude.ai/new',
  grok: 'https://grok.com',
};

/** Chat agents build the connector from the prompt; local agents set it up. */
const CHAT_CLIENTS: ReadonlySet<ConnectClientTabId> = new Set([
  'claude',
  'grok',
  'meta-muse',
]);

function buildPrompt(client: ConnectClientEntry, mcpUrl: string): string {
  if (CHAT_CLIENTS.has(client.id)) return buildConnectOnboardingPrompt(mcpUrl);
  return buildGenfeedAgentSetupPrompt(
    mcpUrl,
    client.id === 'codex' ? client.label : undefined,
  );
}

/**
 * One agent's connect page: a single main action copies the prompt (it carries
 * the MCP server URL) and opens the agent. The prompt and the manual setup sit
 * in two matching collapsibles, both drawn by the guide the Connectors agent
 * page uses. The agent then onboards the member and hands them the $5 link.
 */
export default function AgentConnect({
  clientId,
  onUseHere,
}: FirstDraftsAgentConnectProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.connect');
  const logoUrl = useThemeLogo();
  const [isCopied, setIsCopied] = useState(false);
  const client =
    CONNECT_CLIENTS.find((entry) => entry.id === clientId) ??
    CONNECT_CLIENTS[0];
  const mcpUrl = EnvironmentService.mcpEndpoint;
  const prompt = buildPrompt(client, mcpUrl);
  const openUrl = OPEN_URLS[client.id];
  const agent = client.label;
  const promptGuide: ConnectSetupGuideData = {
    badge: null,
    steps: [
      {
        parts: [
          {
            kind: 'text',
            text: openUrl ? t('openBody', { agent }) : t('openBodyGeneric'),
          },
        ],
        title: t('openTitle', { agent }),
      },
      {
        parts: [
          {
            id: 'onboarding-prompt',
            isMultiline: true,
            kind: 'command',
            label: t('copyPrompt'),
            text: prompt,
          },
        ],
        title: t('pasteTitle'),
      },
      {
        parts: [{ kind: 'text', text: t('approveBody', { agent }) }],
        title: t('approveTitle'),
      },
    ],
    title: t('promptGuideTitle'),
  };
  const manualGuide = buildConnectSetupGuide(client.id, {
    connectUrl: `${EnvironmentService.apps.app}${getConnectorsLandingPath('agents')}`,
    mcpUrl,
  });
  const copyPrompt = () => {
    void ClipboardService.getInstance()
      .copyToClipboard(prompt, { isSilent: true })
      .then(setIsCopied);
  };

  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6 py-2">
      <div
        aria-hidden="true"
        className="flex items-center justify-center gap-4"
      >
        <AgentClientMark client={client} isLarge />
        <span className="flex gap-1.5 text-muted-foreground">
          {[0, 1, 2, 3, 4].map((dot) => (
            <span className="size-1 rounded-full bg-current" key={dot} />
          ))}
        </span>
        <span className="inline-grid size-12 place-items-center rounded-lg border border-border bg-background">
          {logoUrl && (
            <Image
              alt=""
              className="dark:invert"
              height={26}
              src={logoUrl}
              width={26}
            />
          )}
        </span>
      </div>
      <StepHeader
        description={t('description', { agent })}
        title={t('title', { agent })}
      />
      <div className="flex flex-col gap-3">
        {[
          { guide: promptGuide, label: t('seePrompt'), testId: 'prompt' },
          { guide: manualGuide, label: t('manual'), testId: 'manual' },
        ].map((section) => (
          <Collapsible key={section.testId}>
            <CollapsibleTrigger
              className="gap-2 text-sm text-muted-foreground"
              data-testid={`onboarding-connect-${section.testId}`}
            >
              {section.label}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <Card className="mt-2" padding={CardPadding.LG}>
                <ConnectSetupGuide guide={section.guide} />
              </Card>
            </CollapsibleContent>
          </Collapsible>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex justify-end pt-2">
          {openUrl ? (
            <Button asChild className="w-full sm:w-auto" withWrapper={false}>
              <a
                data-testid="onboarding-connect-open"
                href={openUrl}
                onClick={copyPrompt}
                rel="noopener noreferrer"
                target="_blank"
              >
                <ExternalLink aria-hidden="true" className="size-4" />
                {t('copyAndOpen', { agent })}
              </a>
            </Button>
          ) : (
            <CopyButton
              className="w-full sm:w-auto"
              copiedLabel={t('copyPrompt')}
              data-testid="onboarding-connect-open"
              isSilent
              label={t('copyPrompt')}
              onCopied={() => setIsCopied(true)}
              onCopyFailed={() => setIsCopied(false)}
              showLabel
              value={prompt}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            />
          )}
        </div>
        <InlineMessage className="sm:text-right" size="xs" tone="muted">
          {isCopied
            ? t('copied')
            : openUrl
              ? t('pasteHint', { agent })
              : t('pasteHintGeneric')}
        </InlineMessage>
        <p className="text-xs text-muted-foreground sm:text-right">
          <Button
            label={t('useHere')}
            size={ButtonSize.XS}
            onClick={onUseHere}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          />
        </p>
      </div>
    </div>
  );
}
