import { PostMediaThumbnail } from '@genfeedai/agent/components/PostMediaThumbnail';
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
import { MetaLine } from '@ui/typography/meta-line';
import { ExternalLink } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactElement, useMemo, useState } from 'react';

interface WhatWorkedCardProps {
  action: AgentUiActionOf<'what_worked_card'>;
  onUiAction?: AgentUiActionHandler;
}

const LEADING_AT_PATTERN = /^@/;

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
  const locale = useLocale();
  const compact = useMemo(
    () => new Intl.NumberFormat(locale, { notation: 'compact' }),
    [locale],
  );
  const platform = formatPlatformLabel(item.platform) ?? item.platform;
  const posted = item.postedAt
    ? new Date(item.postedAt).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
      })
    : undefined;
  const count = (value: number | undefined): string =>
    value === undefined ? translate('unavailable') : compact.format(value);
  const stats: Array<[string, string]> = [
    [translate('views'), count(item.views)],
    [translate('likes'), count(item.likes)],
    [translate('comments'), count(item.comments)],
    [translate('reposts'), count(item.shares)],
    [translate('saves'), count(item.saves)],
  ];
  if (item.averageWatchSeconds !== undefined) {
    stats.push([
      translate('averageWatch'),
      translate('seconds', { count: Math.round(item.averageWatchSeconds) }),
    ]);
  }
  if (item.multiple !== undefined) {
    stats.push([
      translate('multiple'),
      translate('times', { count: Math.round(item.multiple * 10) / 10 }),
    ]);
  }
  const isChosen = chosenId === item.id;

  return (
    <li
      className="flex min-w-0 items-center gap-3 px-3 py-2.5"
      data-testid="what-worked-item"
    >
      <PostMediaThumbnail label={item.title} media={item.media} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">
          {item.title}
        </p>
        <MetaLine
          as="p"
          items={[
            translate(item.source === 'own' ? 'ownPost' : 'outlierPost'),
            item.author?.handle
              ? `@${item.author.handle.replace(LEADING_AT_PATTERN, '')}`
              : item.author?.name,
            platform,
            posted ? translate('posted', { date: posted }) : undefined,
          ]}
        />
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
          {stats.map(([label, value]) => (
            <div className="flex items-baseline gap-1.5" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        {isChosen ? (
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
        {item.url ? (
          <a
            className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
            href={item.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            {translate('openPost', { platform })}
          </a>
        ) : null}
      </div>
    </li>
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
