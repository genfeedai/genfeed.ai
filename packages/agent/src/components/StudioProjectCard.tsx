import { AGENT_CONVERSATION_SURFACE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import { normalizeAgentAppHref } from '@genfeedai/agent/utils/normalize-agent-app-href';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  AgentStudioProjectApp,
  AgentStudioProjectState,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import {
  Clapperboard,
  ExternalLink,
  Film,
  type LucideIcon,
  Scissors,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

interface StudioProjectCardProps {
  action: AgentUiActionOf<'studio_project_card'>;
  onUiAction?: AgentUiActionHandler;
}

const APP_ICONS: Record<AgentStudioProjectApp, LucideIcon> = {
  clipper: Scissors,
  editor: Film,
  motion: Sparkles,
  storyboard: Clapperboard,
};

/** The shared Badge spells the cancelled tone with one "l". */
const BADGE_STATUS: Record<AgentStudioProjectState, string> = {
  cancelled: 'canceled',
  completed: 'completed',
  draft: 'draft',
  failed: 'failed',
  running: 'running',
};

const MAX_PREVIEWS = 8;

function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * A project the agent made or changed in a creative app, shown in the thread:
 * the app, the project, its state, a strip of its clips, slides or shots, and
 * "Open in <app>", which opens the same project in the app. Follow-ups send a
 * prompt back to this thread.
 */
export function StudioProjectCard({
  action,
  onUiAction,
}: StudioProjectCardProps): ReactElement {
  const translate = useTranslations('agent.studioProjectCard');
  const { orgSlug, brandSlug } = useOrgUrl();
  const AppIcon = APP_ICONS[action.app];
  const appLabel = translate(`apps.${action.app}`);
  const openHref =
    normalizeAgentAppHref(action.openHref, { brandSlug, orgSlug }) ??
    action.openHref;
  const isRunning = action.projectState === 'running';
  const previews = (action.previews ?? []).slice(0, MAX_PREVIEWS);
  const followUps = (action.ctas ?? []).filter(
    (cta) => cta.action === 'send_prompt' && !cta.href,
  );

  return (
    <div
      className={cn(
        AGENT_CONVERSATION_SURFACE_CLASS,
        'mt-1.5 w-full min-w-0 max-w-full overflow-hidden text-left',
      )}
      data-testid="agent-studio-project-card"
    >
      <div className="flex min-w-0 items-center gap-2 px-3 py-2.5">
        <AppIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-xs font-medium text-muted-foreground">
            {appLabel}
          </span>
          <span className="min-w-0 truncate text-sm font-medium text-foreground">
            {action.title}
          </span>
        </div>
        <Badge status={BADGE_STATUS[action.projectState]} />
      </div>

      <div className="space-y-2.5 border-t border-border/50 px-3 pb-2.5 pt-2.5">
        {isRunning ? (
          <Progress
            aria-label={translate('progress', { app: appLabel })}
            isIndeterminate={action.progress === undefined}
            size="sm"
            value={action.progress}
          />
        ) : null}

        {action.description ? (
          <p className="text-xs leading-5 text-muted-foreground">
            {action.description}
          </p>
        ) : null}

        {previews.length > 0 ? (
          <Link
            aria-label={translate('openProject', {
              app: appLabel,
              title: action.title,
            })}
            className="flex gap-1.5 overflow-x-auto pb-0.5"
            href={openHref}
          >
            {previews.map((preview, index) => (
              <span
                className={cn(
                  'relative flex shrink-0 flex-col justify-end overflow-hidden rounded-md border border-border/60 bg-muted',
                  action.previewAspect === 'portrait'
                    ? 'h-32 w-[4.5rem]'
                    : 'h-20 w-36',
                  isRunning && 'opacity-60',
                )}
                key={preview.id}
              >
                <span className="absolute left-1.5 top-1.5 text-2xs font-medium text-muted-foreground">
                  {index + 1}
                </span>
                {preview.durationSeconds !== undefined ? (
                  <span className="absolute right-1 top-1 rounded bg-background/80 px-1 text-2xs text-foreground">
                    {formatSeconds(preview.durationSeconds)}
                  </span>
                ) : null}
                {preview.caption ? (
                  <span className="line-clamp-2 px-1.5 pb-1 text-2xs leading-3 text-foreground">
                    {preview.caption}
                  </span>
                ) : null}
              </span>
            ))}
          </Link>
        ) : null}

        {action.facts?.length ? (
          <p className="text-2xs leading-4 text-muted-foreground">
            {action.facts.join(' · ')}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2.5">
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            <Link href={openHref}>
              <ExternalLink aria-hidden="true" className="size-3.5" />
              {translate('open', { app: appLabel })}
            </Link>
          </Button>
          {followUps.map((cta) => (
            <Button
              key={cta.label}
              label={cta.label}
              onClick={() => {
                if (cta.action) {
                  void onUiAction?.(cta.action, cta.payload);
                }
              }}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
