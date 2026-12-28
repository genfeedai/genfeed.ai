import { AgentPostRow } from '@genfeedai/agent/components/AgentPostRow';
import { AGENT_CONVERSATION_SURFACE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import { useOpenAgentResult } from '@genfeedai/agent/hooks/use-open-agent-result';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { extractTrendsPlatform } from '@genfeedai/agent/utils/extract-trends-platform';
import { normalizeAgentAppHref } from '@genfeedai/agent/utils/normalize-agent-app-href';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { parseScopedAppPath } from '@genfeedai/contracts/constants';
import { formatOutlierMultiple } from '@genfeedai/helpers/formatting/format/format.helper';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

interface PostListCardProps {
  action: AgentUiActionOf<'post_list_card'>;
}

/** Opens the live topics of one platform, or of all, over the conversation. */
function TopicsSeeAllButton({ platform }: { platform: string }): ReactElement {
  const translate = useTranslations('agent.resultModal');
  const openResult = useOpenAgentResult();
  return (
    <Button
      onClick={() => openResult({ id: platform, kind: 'trends' })}
      size={ButtonSize.SM}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    >
      {translate('seeAll')}
    </Button>
  );
}

/**
 * Posts with their numbers, best first: the strongest posts of a niche with
 * the topics around them, or the brand's own top posts.
 */
export function PostListCard({ action }: PostListCardProps): ReactElement {
  const translate = useTranslations('agent.postListCard');
  const pathname = usePathname();
  const trendsPlatform = extractTrendsPlatform(action.id);
  const text = action.posts.length > 0 ? action.description : action.emptyText;
  const href = normalizeAgentAppHref(
    action.primaryCta?.href,
    parseScopedAppPath(pathname),
  );

  return (
    <div
      className={cn(
        AGENT_CONVERSATION_SURFACE_CLASS,
        'mt-1.5 w-full min-w-0 max-w-full divide-y divide-border/50 overflow-hidden text-left',
      )}
      data-testid="post-list-card"
    >
      <div className="space-y-1 px-3 py-2.5">
        <h3 className="truncate text-sm font-medium text-foreground">
          {action.title}
        </h3>
        {text ? (
          <Text as="p" color="muted" size="xs">
            {text}
          </Text>
        ) : null}
      </div>
      {action.posts.length > 0 ? (
        <ul className="divide-y divide-border/50">
          {action.posts.map((item) => (
            <AgentPostRow item={item} key={item.id} testId="post-list-item" />
          ))}
        </ul>
      ) : null}
      {action.topics?.length ? (
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2.5">
          <Text as="span" color="muted" size="xs">
            {translate('topics')}
          </Text>
          {action.topics.map(({ label, platform }) => (
            <Badge
              casing="normal"
              key={`${platform}-${label}`}
              value={label}
              variant="secondary"
            />
          ))}
        </div>
      ) : null}
      {action.openings?.length ? (
        <div className="space-y-1 px-3 py-2.5">
          <Text as="p" color="muted" size="xs">
            {translate('openings')}
          </Text>
          {action.openings.map(({ creatorCount, formula, multiple }) => (
            <Text as="p" key={formula} size="sm">
              {translate('opening', {
                count: creatorCount,
                formula,
                multiple: formatOutlierMultiple(multiple),
              })}
            </Text>
          ))}
        </div>
      ) : null}
      {action.primaryCta && href ? (
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2.5">
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <Link href={href}>{action.primaryCta.label}</Link>
          </Button>
          {trendsPlatform ? (
            <TopicsSeeAllButton platform={trendsPlatform} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
