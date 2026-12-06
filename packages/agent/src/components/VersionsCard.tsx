import { ContentPreviewCard } from '@genfeedai/agent/components/AgentChatMessageCards';
import { AGENT_CONVERSATION_SURFACE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { buildVersionsMorePrompt } from '@genfeedai/contracts/constants';
import type {
  AgentVersionOnBrand,
  AgentVersionTile,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

interface VersionsCardProps {
  action: AgentUiActionOf<'versions_card'>;
  apiService?: AgentApiService;
  onUiAction?: AgentUiActionHandler;
}

/**
 * Why a version is on brand, from its own generation receipt. It claims only
 * what the receipt holds, so a version with no receipt shows no line.
 */
function onBrandLine(
  onBrand: AgentVersionOnBrand | undefined,
  translate: ReturnType<typeof useTranslations>,
): string | undefined {
  if (!onBrand) return undefined;
  if (onBrand.brandMode === 'raw') return translate('rawMode');
  const parts: string[] = [];
  if (onBrand.kitRevision !== undefined) {
    parts.push(translate('kitRevision', { revision: onBrand.kitRevision }));
  }
  if (onBrand.rulesApplied.length > 0) {
    parts.push(
      translate('rules', {
        count: onBrand.rulesApplied.length,
        list: onBrand.rulesApplied.join(', '),
      }),
    );
  }
  if (onBrand.referenceId) {
    parts.push(translate('referenceUsed', { id: onBrand.referenceId }));
  }
  return parts.length > 0
    ? translate('onBrand', { parts: parts.join('; ') })
    : undefined;
}

function VersionTile({
  apiService,
  onUiAction,
  version,
}: {
  apiService?: AgentApiService;
  onUiAction?: AgentUiActionHandler;
  version: AgentVersionTile;
}): ReactElement {
  const translate = useTranslations('agent.versionsCard');
  const line = onBrandLine(version.onBrand, translate);
  return (
    <li className="min-w-0 space-y-1 px-3 py-2.5" data-testid="version-tile">
      <p className="text-sm font-medium text-foreground">{version.label}</p>
      {line ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="version-on-brand"
        >
          {line}
        </p>
      ) : null}
      {/* The tile follows its own asset: it shows progress, then the preview, then the result's buttons. */}
      <ContentPreviewCard
        action={{
          assetId: version.assetId,
          assetKind: version.assetKind,
          id: `${version.id}-preview`,
          // A finished version still waits for its preview address, so it shows progress until then.
          status: version.status === 'failed' ? 'failed' : 'processing',
          title: version.label,
          type: 'content_preview_card',
        }}
        apiService={apiService}
        onUiAction={onUiAction}
      />
    </li>
  );
}

/**
 * The versions of a brief, one tile each. A tile follows its own asset, then
 * shows a playable preview and the buttons of a result card; "Use this" picks
 * that version and the conversation carries on with it. "Generate more" asks
 * for another round of the same brief.
 */
export function VersionsCard({
  action,
  apiService,
  onUiAction,
}: VersionsCardProps): ReactElement {
  const translate = useTranslations('agent.versionsCard');
  const [isMoreSent, setIsMoreSent] = useState(false);
  const morePrompt = buildVersionsMorePrompt(action.briefId, action.rounds + 1);

  return (
    <div
      className={cn(
        AGENT_CONVERSATION_SURFACE_CLASS,
        'mt-1.5 w-full min-w-0 max-w-full overflow-hidden text-left',
      )}
      data-testid="versions-card"
    >
      <div className="px-3 py-2.5">
        <h3 className="text-sm font-medium text-foreground">
          {action.rounds > 1
            ? translate('titleRound', { round: action.rounds })
            : translate('title')}
        </h3>
      </div>
      <ul className="divide-y divide-border/50 border-t border-border/50">
        {action.versions.map((version) => (
          <VersionTile
            apiService={apiService}
            key={version.id}
            onUiAction={onUiAction}
            version={version}
          />
        ))}
      </ul>
      <div className="border-t border-border/50 px-3 py-2.5">
        <Button
          isDisabled={!onUiAction || isMoreSent || !morePrompt}
          label={translate('generateMore')}
          onClick={() => {
            setIsMoreSent(true);
            void onUiAction?.('send_prompt', { prompt: morePrompt });
          }}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
      </div>
    </div>
  );
}
