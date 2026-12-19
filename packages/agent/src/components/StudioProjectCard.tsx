import { AGENT_CONVERSATION_SURFACE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import { normalizeAgentAppHref } from '@genfeedai/agent/utils/normalize-agent-app-href';
import {
  ButtonSize,
  ButtonVariant,
  IngredientCategory,
} from '@genfeedai/contracts';
import {
  isConversationPathname,
  isCreativeTool,
  withCreativeToolParam,
} from '@genfeedai/contracts/constants';
import type {
  AgentStudioProjectApp,
  AgentStudioProjectPreview,
  AgentStudioProjectPreviewMedia,
  AgentStudioProjectState,
  IIngredient,
} from '@genfeedai/contracts/interfaces';
import { Metadata } from '@genfeedai/models/content/metadata.model';
import { Image as IngredientImage } from '@genfeedai/models/ingredients/image.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { LightboxThumbnail } from '@ui/layouts/lightbox/LightboxMedia';
import MediaLightbox from '@ui/layouts/lightbox/MediaLightbox';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import { MetaLine } from '@ui/typography/meta-line';
import {
  Clapperboard,
  ExternalLink,
  Film,
  type LucideIcon,
  PanelRight,
  Play,
  Scissors,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactElement, type ReactNode, useMemo, useState } from 'react';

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

type PreviewAspect = 'landscape' | 'portrait';

/**
 * The ingredient the shared media viewer opens for a tile. It starts from a
 * pending preview grant, so the viewer asks the API for a short-lived one
 * scoped to the viewer's organization before it shows anything.
 */
function toViewerIngredient(
  media: AgentStudioProjectPreviewMedia,
  label: string,
  aspect: PreviewAspect,
): IIngredient {
  const isVideo = media.kind === 'video';
  const ingredient = {
    category: isVideo ? IngredientCategory.VIDEO : IngredientCategory.IMAGE,
    id: media.ingredientId,
    mediaDelivery: {
      expiresAt: null,
      id: media.ingredientId,
      purpose: 'preview' as const,
      state: 'PENDING' as const,
      url: null,
    },
    metadata: new Metadata({
      height: aspect === 'portrait' ? 16 : 9,
      label,
      width: aspect === 'portrait' ? 9 : 16,
    }),
  };
  return isVideo ? new Video(ingredient) : new IngredientImage(ingredient);
}

function PreviewFrame({
  aspect,
  children,
  isDimmed,
  isFocusable = false,
}: {
  aspect: PreviewAspect;
  children: ReactNode;
  isDimmed: boolean;
  /** Inside a tile button: show its keyboard focus on the frame. */
  isFocusable?: boolean;
}): ReactElement {
  return (
    <span
      className={cn(
        'relative flex shrink-0 flex-col justify-end overflow-hidden rounded-md border border-border/60 bg-muted',
        aspect === 'portrait' ? 'h-32 w-[4.5rem]' : 'h-20 w-36',
        isDimmed && 'opacity-60',
        isFocusable &&
          'group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background',
      )}
    >
      {children}
    </span>
  );
}

function PreviewLabels({
  index,
  preview,
}: {
  index: number;
  preview: AgentStudioProjectPreview;
}): ReactElement {
  return (
    <>
      <span className="absolute left-1.5 top-1.5 rounded bg-background/80 px-1 text-2xs font-medium text-muted-foreground">
        {index + 1}
      </span>
      {preview.durationSeconds !== undefined ? (
        <span className="absolute right-1 top-1 rounded bg-background/80 px-1 text-2xs text-foreground">
          {formatSeconds(preview.durationSeconds)}
        </span>
      ) : null}
      {preview.caption ? (
        <span className="relative line-clamp-2 bg-background/70 px-1.5 py-1 text-2xs leading-3 text-foreground">
          {preview.caption}
        </span>
      ) : null}
    </>
  );
}

/** A tile with finished media: its first frame or still, and a play button. */
function PlayablePreview({
  aspect,
  index,
  ingredient,
  label,
  onOpen,
  preview,
}: {
  aspect: PreviewAspect;
  index: number;
  ingredient: IIngredient;
  label: string;
  onOpen: () => void;
  preview: AgentStudioProjectPreview;
}): ReactElement {
  const isVideo = preview.media?.kind === 'video';

  return (
    <Button
      ariaLabel={label}
      className="group shrink-0"
      onClick={onOpen}
      textTransform="none"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      <PreviewFrame aspect={aspect} isDimmed={false} isFocusable>
        {/* The shared viewer thumbnail asks for the tile's own preview grant. */}
        <span aria-hidden="true" className="absolute inset-0">
          <LightboxThumbnail isVideo={isVideo} item={ingredient} />
        </span>
        {isVideo ? (
          <span className="absolute left-1/2 top-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-background/80">
            <Play aria-hidden="true" className="size-3.5 text-foreground" />
          </span>
        ) : null}
        <PreviewLabels index={index} preview={preview} />
      </PreviewFrame>
    </Button>
  );
}

/**
 * A project the agent made or changed in a creative app, shown in the thread:
 * the app, the project, its state, a strip of its clips, slides or shots, and
 * "Open in <app>", which opens the same project beside the conversation or in
 * the app. Follow-ups send a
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
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // On the conversation's page the project opens beside it. Anywhere else, and
  // for an app that has no panel, the link goes to the app's own page.
  const panelQuery =
    isConversationPathname(pathname) && isCreativeTool(action.app)
      ? withCreativeToolParam(searchParams?.toString() ?? '', {
          projectId: action.projectId,
          tool: action.app,
        })
      : null;
  const openHref = panelQuery
    ? `${pathname}?${panelQuery}`
    : (normalizeAgentAppHref(action.openHref, { brandSlug, orgSlug }) ??
      action.openHref);
  const OpenIcon = panelQuery ? PanelRight : ExternalLink;
  const isRunning = action.projectState === 'running';
  const previews = (action.previews ?? []).slice(0, MAX_PREVIEWS);
  const aspect: PreviewAspect = action.previewAspect ?? 'landscape';
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // One viewer item per tile that has finished media, in strip order.
  const viewerItems = useMemo(
    () =>
      previews.flatMap((preview, index) =>
        preview.media
          ? [
              {
                index,
                ingredient: toViewerIngredient(
                  preview.media,
                  preview.caption ?? `${action.title} ${index + 1}`,
                  aspect,
                ),
              },
            ]
          : [],
      ),
    [previews, action.title, aspect],
  );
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

        {previews.length > 0 && viewerItems.length === 0 ? (
          <Link
            aria-label={translate('openProject', {
              app: appLabel,
              title: action.title,
            })}
            className="flex gap-1.5 overflow-x-auto pb-0.5"
            href={openHref}
            scroll={!panelQuery}
          >
            {previews.map((preview, index) => (
              <PreviewFrame
                aspect={aspect}
                isDimmed={isRunning}
                key={preview.id}
              >
                <PreviewLabels index={index} preview={preview} />
              </PreviewFrame>
            ))}
          </Link>
        ) : null}

        {viewerItems.length > 0 ? (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {previews.map((preview, index) => {
              const viewerPosition = viewerItems.findIndex(
                (item) => item.index === index,
              );
              const viewerItem = viewerItems[viewerPosition];
              if (!viewerItem || !preview.media) {
                // Not rendered yet: nothing to play, so the tile only marks
                // its place in the strip.
                return (
                  <PreviewFrame aspect={aspect} isDimmed key={preview.id}>
                    <PreviewLabels index={index} preview={preview} />
                  </PreviewFrame>
                );
              }
              return (
                <PlayablePreview
                  aspect={aspect}
                  index={index}
                  ingredient={viewerItem.ingredient}
                  key={preview.id}
                  label={translate(
                    preview.media.kind === 'video' ? 'play' : 'view',
                    { number: index + 1 },
                  )}
                  onOpen={() => setViewerIndex(viewerPosition)}
                  preview={preview}
                />
              );
            })}
          </div>
        ) : null}

        {action.facts?.length ? (
          <MetaLine as="p" size="2xs" items={action.facts} />
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2.5">
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            <Link href={openHref} scroll={!panelQuery}>
              <OpenIcon aria-hidden="true" className="size-3.5" />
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
      {viewerIndex !== null && viewerItems.length > 0 ? (
        <MediaLightbox
          items={viewerItems.map((item) => item.ingredient)}
          onClose={() => setViewerIndex(null)}
          open
          startIndex={Math.min(viewerIndex, viewerItems.length - 1)}
        />
      ) : null}
    </div>
  );
}
