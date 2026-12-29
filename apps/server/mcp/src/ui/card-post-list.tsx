import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { McpCardPost } from '@mcp/shared/interfaces/mcp-app.interface';
import type { PostListProps } from '@mcp/shared/interfaces/mcp-preview.interface';
import {
  FollowUpFeedback,
  followUpLabel,
  isFollowUpLocked,
} from '@mcp/ui/card-parts';
import { ReplyHint, useReplyMode } from '@mcp/ui/card-replies';
import { replyFor } from '@mcp/ui/card-tool-calls';
import { mediaUrl, trustedImageUrl } from '@mcp/ui/card-urls';
import { useFreshPosts } from '@mcp/ui/use-card-media';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { getConnectedAccountText } from '@ui/display/connected-account/connected-account.util';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import Image from 'next/image';
import { useId, useState } from 'react';

function postedOn(value: string | undefined): string {
  const date = new Date(value ?? '');
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The row's picture, or nothing once it cannot load: the row still reads. */
function PostCover({
  cover,
  onFail,
  onResize,
  origins,
}: Pick<PostListProps, 'onResize' | 'origins'> &
  Pick<McpCardPost, 'cover'> & { onFail(): void }) {
  // A cover link expires; a fresh one gets its own try.
  const [failedUrl, setFailedUrl] = useState<string>();
  const isVideo = cover?.kind === 'video';
  const url = isVideo
    ? mediaUrl(cover.url, origins)
    : trustedImageUrl(cover?.url, origins);
  if (!url || failedUrl === url) return null;
  const onError = () => {
    setFailedUrl(url);
    onResize();
    onFail();
  };
  return (
    <span
      aria-hidden="true"
      className="relative size-14 shrink-0 overflow-hidden rounded-md bg-muted min-[26rem]:size-16"
    >
      {isVideo ? (
        <VideoPlayer
          ariaLabel=""
          className="pointer-events-none absolute inset-0 size-full"
          config={{
            autoPlay: false,
            controls: false,
            loop: false,
            muted: true,
            playsInline: true,
            preload: 'metadata',
          }}
          mediaClassName="size-full object-cover"
          mediaProps={{ onError, tabIndex: -1 }}
          onPlaybackError={onError}
          src={url}
        />
      ) : (
        <Image
          alt=""
          className="object-cover outline-media"
          fill
          loading="lazy"
          onError={onError}
          src={url}
        />
      )}
    </span>
  );
}

function PostNumbers({ multiple, stats }: McpCardPost) {
  if (!multiple && !stats.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {multiple ? (
        <span className="inline-flex items-center gap-1.5">
          <Badge
            casing="normal"
            value={multiple.value}
            variant={multiple.tone ?? 'secondary'}
          />
          their usual views
        </span>
      ) : null}
      {stats.map(({ label, tone, value }) => (
        <span key={label} className="inline-flex items-center gap-1">
          {tone ? (
            <Badge casing="normal" value={value} variant={tone} />
          ) : (
            <span className="font-semibold tabular-nums text-foreground">
              {value}
            </span>
          )}
          {label}
        </span>
      ))}
    </div>
  );
}

function PostRow({
  followUps,
  isActionPending,
  onAction,
  onPictureFail,
  onResize,
  origins,
  post,
  renderLink,
}: Omit<PostListProps, 'onReread' | 'posts'> & {
  onPictureFail(): void;
  post: McpCardPost;
}) {
  const isReplyMode = useReplyMode();
  const state = followUps?.get(post.id);
  const account = post.account && {
    ...post.account,
    avatarUrl: trustedImageUrl(post.account.avatarUrl, origins),
  };
  const names = account && getConnectedAccountText(account);
  const actions = isReplyMode ? [] : (post.actions ?? []);
  const [lead, ...others] = actions;
  const renderButton = (
    action: (typeof actions)[number],
    variant: ButtonVariant,
  ) => (
    <Button
      key={action.label}
      size={ButtonSize.SM}
      variant={variant}
      withWrapper={false}
      isDisabled={isActionPending || isFollowUpLocked(action, state)}
      aria-pressed={state?.prompt === action.prompt}
      ariaLabel={`${action.label} ${post.text}`}
      onClick={() => onAction(action, post.id)}
    >
      {followUpLabel(action.label, state)}
    </Button>
  );
  const meta = (
    <MetaLine
      as="p"
      items={[
        names ? (
          <span key="who" className="break-all font-medium text-foreground">
            {names.primary}
          </span>
        ) : undefined,
        names && names.primary !== names.platformLabel
          ? names.platformLabel
          : undefined,
        ...(post.details ?? []),
        postedOn(post.date),
      ]}
    />
  );
  return (
    <li
      className="grid min-w-0 items-start grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_1fr] gap-x-3 gap-y-1.5 py-3 first:pt-1 last:pb-0"
      data-testid="listed-post"
    >
      {account ? (
        <ConnectedAccountAvatar
          account={account}
          isDecorative
          onImageError={onPictureFail}
          size="md"
        />
      ) : null}
      <div
        className={`flex min-w-0 flex-col gap-1 ${account ? '' : 'col-span-2'}`}
      >
        {names ? meta : null}
        <Text
          as="p"
          size="sm"
          weight={names ? undefined : 'medium'}
          className="line-clamp-2 break-words"
        >
          {post.text}
        </Text>
        {names ? null : meta}
      </div>
      <div className="flex items-start gap-1 min-[26rem]:row-span-2">
        <PostCover
          cover={post.cover}
          onFail={onPictureFail}
          onResize={onResize}
          origins={origins}
        />
        {post.url
          ? renderLink(post.url, post.linkLabel ?? `Open ${post.text}`)
          : null}
      </div>
      {post.multiple || post.stats.length || actions.length ? (
        <div className="col-span-full flex flex-col gap-2 min-[26rem]:col-span-1 min-[26rem]:col-start-2">
          <PostNumbers {...post} />
          {actions.length ? (
            <div className="flex flex-wrap items-center gap-2">
              {lead ? renderButton(lead, ButtonVariant.SECONDARY) : null}
              {others.map((action) =>
                renderButton(action, ButtonVariant.GHOST),
              )}
            </div>
          ) : null}
          <FollowUpFeedback state={state} />
        </div>
      ) : null}
    </li>
  );
}

/**
 * Posts, stories or review items one under the other, each with who it is
 * from, its first lines, its numbers and one link. Every card that holds
 * several lists them here, so none reads as a bullet of plain text. Posts of
 * different groups get a list and a heading each.
 */
export function PostList({ onReread, posts: listed, ...rest }: PostListProps) {
  const headingId = useId();
  const { posts, reread } = useFreshPosts({
    onReread,
    onResize: rest.onResize,
    posts: listed,
  });
  const groups = [...new Set(posts.map(({ group }) => group))].map(
    (group) => [group, posts.filter((post) => post.group === group)] as const,
  );
  const isReplyMode = useReplyMode();
  // One example teaches the reply; ten would hide the posts.
  const example = posts.find((post) => post.actions?.length);
  return (
    <div className="flex flex-col gap-3">
      {groups.map(([group, rows], index) => (
        <section
          key={group ?? ''}
          aria-labelledby={group ? `${headingId}-${index}` : undefined}
          className="flex flex-col gap-1 not-first:pt-4"
        >
          {group ? (
            <Text
              as="h3"
              id={`${headingId}-${index}`}
              size="xs"
              color="muted"
              weight="medium"
            >
              {group}
            </Text>
          ) : null}
          <ul className="flex flex-col divide-y divide-border">
            {rows.map((post) => (
              <PostRow
                key={post.id}
                post={post}
                {...rest}
                onPictureFail={reread}
              />
            ))}
          </ul>
        </section>
      ))}
      {isReplyMode && example ? (
        <ReplyHint
          lead="To pick a post, reply in the chat with its first words:"
          replies={(example.actions ?? []).map((action) =>
            replyFor(action, example.text),
          )}
        />
      ) : null}
    </div>
  );
}
