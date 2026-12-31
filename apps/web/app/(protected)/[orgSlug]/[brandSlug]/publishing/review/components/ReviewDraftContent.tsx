import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import {
  CredentialPlatform,
  formatPlatformLabel,
  parsePlatform,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { isXArticleTargetSettings } from '@genfeedai/contracts/api-types/contracts';
import type {
  ICredential,
  IPost,
  ITurboRunItem,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { containsHtmlTag } from '@helpers/security/html-markup.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import HtmlContent from '@ui/display/html-content/HtmlContent';
import { UNASSIGNED_PREVIEW_PLATFORM } from '@ui/posts/platform-preview/PlatformPreview.data';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import TargetPreview from '@/components/previews/TargetPreview';
import { useIsCompactViewport } from '@/components/workspace-shell/use-compact-viewport';
import PostDetailThreadPreview from '@/features/posts/detail/components/PostDetailThreadPreview';
import {
  buildPostMedia,
  buildPostTargetPreview,
} from '@/features/posts/detail/post-detail-preview.helpers';
import type { PostDetailThreadPreviewProps } from '@/features/posts/props/post-detail-thread-preview.props';
import type {
  ReviewDraftContentProps,
  ReviewDraftPlan,
} from '@/props/publishing/review-queue.props';
import ReviewDraftTarget from './ReviewDraftTarget';
import ReviewMedia from './ReviewMedia';
import {
  buildReviewItemTargetPreview,
  formatReviewItemStatus,
  getReviewFormatLabel,
  getReviewItemBadgeStatus,
} from './review-item.helpers';
import { isReadingFormat } from './review-piece.helpers';
import { formatReviewDate, isLateDraft } from './review-schedule.helpers';
import { isReadyToReview } from './review-state';

const H1_PATTERN = /<h1[\s>]/i;

/** What is left of the window under the page's header and toolbar. */
const MEDIA_MAX_HEIGHT = 'max(20rem, 100dvh - 13rem)';

/** The post as one account shows it, or as its network does without one. */
function buildDraftPreview({
  credential,
  item,
  plan,
  post,
  translate,
}: {
  credential: ICredential | undefined;
  item: ITurboRunItem;
  plan: ReviewDraftPlan | null;
  post: IPost | null;
  translate: ReturnType<typeof useTranslations>;
}): PostDetailThreadPreviewProps | null {
  const platform =
    credential?.platform ??
    (plan
      ? (plan.network ??
        // The neutral layout of a post that has no network yet.
        (UNASSIGNED_PREVIEW_PLATFORM as CredentialPlatform))
      : (post?.platform ?? parsePlatform(item.platform)));
  const preview =
    (post &&
      buildPostTargetPreview(
        {
          ...post,
          credentialId: credential?.id,
          platform,
          // Settings are written for one network and mean nothing on another.
          targetSettings:
            post.platform === platform ? post.targetSettings : undefined,
        },
        post.description ?? '',
        credential,
      )) ||
    buildReviewItemTargetPreview(item, translate, credential, platform);
  if (!preview) return null;
  return {
    preview: credential
      ? preview
      : {
          ...preview,
          credential: {
            ...preview.credential,
            externalName: translate('target.noAccount'),
          },
        },
    replies: (post?.children ?? [])
      .toSorted((left, right) => (left.order ?? 0) - (right.order ?? 0))
      .map((child) => ({
        caption: stripHtmlToPlainText(child.description),
        id: child.id,
        media: buildPostMedia(child),
      })),
  };
}

/** The draft as its reader will meet it: an article to read, or a post. */
export default function ReviewDraftContent({
  children,
  isActioning,
  isRewriting,
  onPlanChange,
  piece,
  plan,
  post,
}: ReviewDraftContentProps) {
  const translate = useTranslations('pages.publishing.review');
  const translateRewrite = useTranslations('common.turboRewrite');
  const { brands } = useBrand();
  const isCompact = useIsCompactViewport();
  const { item, run } = piece;
  const text =
    post?.description?.trim() || item.caption?.trim() || item.prompt?.trim();
  const media = post ? buildPostMedia(post) : [];
  const mediaUrl = item.mediaUrl ?? media[0]?.url ?? null;
  const plannedDate =
    plan?.scheduledDate ?? post?.scheduledDate ?? item.scheduledDate;
  const brandLabel =
    brands.length > 1
      ? brands.find((brand) => getBrandEntityId(brand) === run.brandId)?.label
      : undefined;
  const isReading = isReadingFormat(item.format);
  const platform = parsePlatform(item.platform);
  const picked = plan?.picked ?? [];
  const previews = isReading
    ? []
    : (picked.length > 0 ? picked : [undefined]).flatMap((credential) => {
        const preview = buildDraftPreview({
          credential,
          item,
          plan,
          post,
          translate,
        });
        return preview ? [{ ...preview, id: credential?.id ?? 'draft' }] : [];
      });
  const isHtml = Boolean(text && containsHtmlTag(text));
  const title = post?.label?.trim();
  const isReady = isReadyToReview(item);

  const [firstPreview] = previews;
  // The media of one post is the same for every account it goes to.
  const besidePreview =
    !isCompact &&
    firstPreview &&
    firstPreview.preview.release.media.length > 0 &&
    !isXArticleTargetSettings(
      firstPreview.preview.target.platform,
      firstPreview.preview.target.settings,
    )
      ? firstPreview.preview
      : null;

  const content = (
    <div className="flex flex-col gap-4 pb-6">
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {plan ? (
          brandLabel ? (
            <MetaLine items={[brandLabel]} size="sm" />
          ) : null
        ) : (
          <MetaLine
            items={[
              getReviewFormatLabel(item.format, translate),
              platform ? formatPlatformLabel(platform) : null,
              brandLabel,
              plannedDate
                ? formatReviewDate(plannedDate)
                : translate('detail.notScheduled'),
            ]}
            size="sm"
          />
        )}
        {isLateDraft(item, plannedDate) ? (
          <Badge casing="normal" variant="warning">
            {translate('late.badge')}
          </Badge>
        ) : null}
        {isReady ? null : (
          <Badge status={getReviewItemBadgeStatus(item)}>
            {formatReviewItemStatus(item, translate)}
          </Badge>
        )}
      </div>

      {plan ? (
        <ReviewDraftTarget
          canChange={isReady}
          isDisabled={isActioning || isRewriting}
          onPick={(credentialIds) => onPlanChange({ credentialIds })}
          plan={plan}
        />
      ) : null}

      {isRewriting ? (
        <InlineMessage tone="muted">
          {translateRewrite('progress')}
        </InlineMessage>
      ) : null}
      {item.status === TurboRunItemStatus.FAILED && item.error ? (
        <InlineMessage tone="error">{item.error}</InlineMessage>
      ) : null}

      {previews.length > 0 ? (
        previews.map(({ id, ...preview }) => (
          <PostDetailThreadPreview
            key={id}
            {...preview}
            preview={
              besidePreview
                ? { ...preview.preview, presentation: 'text' }
                : preview.preview
            }
          />
        ))
      ) : (
        <>
          {mediaUrl ? (
            <ReviewMedia
              label={translate('detail.preview')}
              mediaUrl={mediaUrl}
            />
          ) : null}
          {isReading && title && !(text && H1_PATTERN.test(text)) ? (
            <h2 className="text-balance text-2xl font-semibold text-foreground">
              {title}
            </h2>
          ) : null}
          {!text ? (
            <p className="text-sm text-muted-foreground">
              {translate('detail.noCaption')}
            </p>
          ) : isHtml ? (
            <HtmlContent
              className="prose-base break-words leading-7"
              content={text}
            />
          ) : (
            <p className="whitespace-pre-wrap break-words text-base leading-7 text-foreground">
              {text}
            </p>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="@container/piece flex flex-1 flex-col">
      <article
        className={cn(
          'group/piece mx-auto flex w-full max-w-2xl flex-1 flex-col',
          besidePreview &&
            '@2xl/piece:max-w-none @2xl/piece:flex-row @2xl/piece:justify-center @2xl/piece:gap-6 @4xl/piece:gap-10',
        )}
        data-beside={besidePreview ? '' : undefined}
      >
        {besidePreview ? (
          <div className="min-w-0 max-w-full self-center pb-6 @2xl/piece:sticky @2xl/piece:top-0 @2xl/piece:self-start">
            <TargetPreview
              {...besidePreview}
              mediaMaxHeight={MEDIA_MAX_HEIGHT}
              presentation="media"
            />
          </div>
        ) : null}
        <div
          className={
            besidePreview
              ? // In one column the decision sticks to the window's bottom edge
                // for as long as the picture above it is on screen.
                'contents @2xl/piece:flex @2xl/piece:w-88 @2xl/piece:shrink-0 @2xl/piece:flex-col @4xl/piece:w-100'
              : 'flex min-w-0 flex-1 flex-col'
          }
        >
          {content}
          {platform === CredentialPlatform.YOUTUBE ? (
            <YouTubeUploadDeclaration />
          ) : null}
          {children}
        </div>
      </article>
    </div>
  );
}
