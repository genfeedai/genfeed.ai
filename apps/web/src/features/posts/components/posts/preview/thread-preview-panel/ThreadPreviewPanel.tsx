'use client';

import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import Card from '@ui/card/Card';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type {
  PostPreviewItemProps,
  ThreadPreviewPanelProps,
} from '@/features/posts/props/thread-preview-panel.props';
import { useIngredientMediaUrl } from '@/hooks/media/use-ingredient-media-url';

const HTML_TAGS_PATTERN = /<[^>]*>/g;

const TWITTER_CHAR_LIMIT = 280;

/**
 * Extract text content from HTML string for character counting
 */
function getTextContent(html: string): string {
  if (typeof window === 'undefined') {
    // Server-side: simple regex to strip HTML tags
    return html.replace(HTML_TAGS_PATTERN, '').trim();
  }
  // Client-side: use DOM to extract text (sanitize first to prevent XSS)
  const div = document.createElement('div');
  div.textContent = html.replace(HTML_TAGS_PATTERN, '');
  return div.textContent || '';
}

function isVideoIngredient(ingredient: IIngredient): boolean {
  return (
    ingredient.category === IngredientCategory.VIDEO ||
    ingredient.category === IngredientCategory.VIDEO_EDIT
  );
}

function PostPreviewMedia({ ingredient }: { ingredient: IIngredient }) {
  const videoUrl = useIngredientMediaUrl(ingredient);

  if (isVideoIngredient(ingredient)) {
    return (
      <div className="mt-3 mx-auto max-h-[60vh] w-fit max-w-full overflow-hidden rounded-md">
        <VideoPlayer
          src={videoUrl}
          thumbnail={ingredient.thumbnailUrl}
          config={{
            controls: true,
            loop: false,
            muted: true,
            playsInline: true,
            preload: 'metadata',
          }}
        />
      </div>
    );
  }

  return (
    <div className="relative mt-3 aspect-video w-full overflow-hidden rounded-md bg-background">
      <IngredientThumbnail
        alt=""
        className="object-contain"
        ingredient={ingredient}
        sizes="(max-width: 768px) 100vw, 50vw"
      />
    </div>
  );
}

/**
 * Single post preview in the thread
 */
function PostPreviewItem({
  content,
  media = [],
  status,
  index,
  isLast,
}: PostPreviewItemProps) {
  const translate = useTranslations('pages.posts.threadPreview');

  const textContent = getTextContent(content || '');
  const charCount = textContent.length;
  const isOverLimit = charCount > TWITTER_CHAR_LIMIT;

  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        <div className="size-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-sm font-medium shrink-0">
          {index + 1}
        </div>
        {!isLast && <div className="w-0.5 flex-1 bg-muted mt-2 min-h-8" />}
      </div>

      <div className="flex-1">
        <Card>
          {textContent ? (
            <p className="whitespace-pre-wrap text-base text-foreground">
              {textContent}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground italic">
              {translate('emptyPost')}
            </p>
          )}
          {media.map((ingredient) => (
            <PostPreviewMedia key={ingredient.id} ingredient={ingredient} />
          ))}
          <div className="mt-2 flex items-center justify-end gap-2">
            {status}
            <InlineMessage
              as="span"
              className="tabular-nums"
              role="none"
              size="xs"
              tone={isOverLimit ? 'error' : 'muted'}
            >
              {charCount}/{TWITTER_CHAR_LIMIT}
            </InlineMessage>
          </div>
        </Card>
      </div>
    </div>
  );
}

/**
 * Clean read-only preview panel showing the full thread.
 * No textboxes or buttons - just the content as it will appear.
 */
export default function ThreadPreviewPanel({
  parent,
  replies,
  className = '',
}: ThreadPreviewPanelProps) {
  const translate = useTranslations('pages.posts.threadPreview');

  const allPosts = [parent, ...replies];
  const postCount = allPosts.length;
  const readyCount = allPosts.filter(
    (t) => t.content.trim().length > 0 || (t.media?.length ?? 0) > 0,
  ).length;

  return (
    <div className={`space-y-4 ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">{translate('threadPreview')}</h3>
        <Badge variant="secondary" className="tabular-nums">
          {translate('readyCount', { ready: readyCount, total: postCount })}
        </Badge>
      </div>

      {/* Thread content */}
      <div className="space-y-4">
        {allPosts.map((post, index) => (
          <PostPreviewItem
            key={post.id || `post-${index}`}
            id={post.id || `post-${index}`}
            content={post.content}
            media={post.media}
            status={post.status}
            index={index}
            isLast={index === allPosts.length - 1}
          />
        ))}
      </div>
    </div>
  );
}
