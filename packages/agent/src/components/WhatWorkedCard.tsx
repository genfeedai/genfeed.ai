import { AgentPostRow } from '@genfeedai/agent/components/AgentPostRow';
import { AGENT_CONVERSATION_SURFACE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  buildWhatWorkedAnalyzePrompt,
  buildWhatWorkedReferencePrompt,
  WHAT_WORKED_CONTINUE_WITHOUT_PROMPT,
} from '@genfeedai/contracts/constants';
import type { AgentWhatWorkedItem } from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { buttonVariants } from '@ui/primitives/button.variants';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

interface WhatWorkedCardProps {
  action: AgentUiActionOf<'what_worked_card'>;
  onUiAction?: AgentUiActionHandler;
}

function ItemRow({
  chosenId,
  item,
  onAnalyze,
  onChoose,
}: {
  chosenId: string | null;
  item: AgentWhatWorkedItem;
  onAnalyze: (item: AgentWhatWorkedItem) => void;
  onChoose: (item: AgentWhatWorkedItem) => void;
}): ReactElement {
  const translate = useTranslations('agent.whatWorkedCard');
  return (
    <AgentPostRow
      item={item}
      sourceLabel={translate(item.source === 'own' ? 'ownPost' : 'outlierPost')}
      testId="what-worked-item"
    >
      {chosenId === item.id ? (
        <Badge variant="secondary">{translate('reference')}</Badge>
      ) : (
        <Button
          isDisabled={chosenId !== null}
          label={translate('useAsReference')}
          onClick={() => onChoose(item)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
      )}
      <Button
        isDisabled={chosenId !== null}
        label={translate('analyze')}
        onClick={() => onAnalyze(item)}
        size={ButtonSize.SM}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      />
    </AgentPostRow>
  );
}

/**
 * What worked for this brand: its own best posts for a format and the
 * strongest outliers in its niche, with their numbers. "Use as reference" sends
 * a prompt naming the pick back to the thread; the agent then says what it
 * takes from it. With nothing to show the card says so and offers to carry on
 * without a reference.
 */
export function WhatWorkedCard({
  action,
  onUiAction,
}: WhatWorkedCardProps): ReactElement {
  const translate = useTranslations('agent.whatWorkedCard');
  const { orgHref } = useOrgUrl();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const platform = action.platform
    ? (formatPlatformLabel(action.platform) ?? action.platform)
    : undefined;
  const title = platform
    ? translate('titleOnPlatform', { days: action.periodDays, platform })
    : translate('title', { days: action.periodDays });

  const choose = (item: AgentWhatWorkedItem): void => {
    const prompt = buildWhatWorkedReferencePrompt({
      id: item.id,
      source: item.source,
    });
    if (!prompt) return;
    setChosenId(item.id);
    void onUiAction?.('send_prompt', { prompt });
  };

  const analyze = (item: AgentWhatWorkedItem): void => {
    const prompt = buildWhatWorkedAnalyzePrompt({
      id: item.id,
      source: item.source,
    });
    if (prompt) void onUiAction?.('send_prompt', { prompt });
  };

  return (
    <div
      className={cn(
        AGENT_CONVERSATION_SURFACE_CLASS,
        'mt-1.5 w-full min-w-0 max-w-full overflow-hidden text-left',
      )}
      data-testid="what-worked-card"
    >
      <div className="px-3 py-2.5">
        <h3 className="truncate text-sm font-medium text-foreground">
          {title}
        </h3>
      </div>
      {action.items.length > 0 ? (
        <ul className="divide-y divide-border/50 border-t border-border/50">
          {action.items.map((item) => (
            <ItemRow
              chosenId={chosenId}
              item={item}
              key={`${item.source}-${item.id}`}
              onAnalyze={analyze}
              onChoose={choose}
            />
          ))}
        </ul>
      ) : (
        <div
          className="space-y-2.5 border-t border-border/50 px-3 py-3"
          data-testid="what-worked-empty"
        >
          <p className="text-sm font-medium text-foreground">
            {translate('emptyTitle')}
          </p>
          <p className="text-xs leading-5 text-muted-foreground">
            {translate('emptyBody', { days: action.periodDays })}
          </p>
          <Button
            isDisabled={!onUiAction || chosenId !== null}
            label={translate('continueWithout')}
            onClick={() => {
              setChosenId('none');
              void onUiAction?.('send_prompt', {
                prompt: WHAT_WORKED_CONTINUE_WITHOUT_PROMPT,
              });
            }}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          />
        </div>
      )}
      <div className="border-t border-border/50 px-3 py-2.5">
        <a
          href={orgHref(APP_ROUTES.ANALYTICS.OVERVIEW)}
          className={cn(
            buttonVariants({
              size: ButtonSize.SM,
              variant: ButtonVariant.SECONDARY,
            }),
            'inline-flex w-fit no-underline',
          )}
        >
          {translate('openAnalytics')}
        </a>
      </div>
    </div>
  );
}
