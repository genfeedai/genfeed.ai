import {
  inviteClaimInstructions,
  inviteExpiryLine,
  invitePreparedLine,
} from '@data/invite-copy';
import { formatPlatformLabel } from '@genfeedai/contracts';
import type {
  IPublicContentPreview,
  IPublicContentPreviewPost,
} from '@genfeedai/contracts/interfaces';

function contextLines(brand: IPublicContentPreview['brand']): string[] {
  return [
    ['About', brand.description],
    ['Tone', brand.tone],
    ['Style', brand.style],
    ['Audience', brand.audience?.join(', ')],
    ['Values', brand.values?.join(', ')],
    ['Messaging', brand.messagingPillars?.join(', ')],
  ].flatMap(([label, value]) =>
    value ? [`- ${label}: ${value.replace(/\s+/g, ' ')}`] : [],
  );
}

function postLines({ media, text }: IPublicContentPreviewPost): string[] {
  return [
    ...(text ? [text, ''] : []),
    ...media.map(
      (item, index) =>
        `- ${item.kind === 'video' ? 'Video' : 'Image'} ${index + 1}: <${item.url}>`,
    ),
    ...(media.length > 0 ? [''] : []),
  ];
}

/** The private page as plain Markdown, for the visitor's agent. */
export function buildInviteMarkdown({
  pageUrl,
  preview,
}: {
  pageUrl: string;
  preview: IPublicContentPreview;
}): string {
  const context = contextLines(preview.brand);
  const hasMedia = preview.items.some((item) =>
    [item, ...item.replies].some((post) => post.media.length > 0),
  );

  return [
    `# ${preview.brand.name} (@${preview.handle})`,
    '',
    invitePreparedLine(preview.brand.name),
    inviteExpiryLine(preview.expiresAt),
    '',
    ...(context.length > 0 ? ['## Brand context', '', ...context, ''] : []),
    '## Drafts',
    '',
    ...preview.items.flatMap((item, index) => [
      `### ${index + 1}. ${formatPlatformLabel(item.platform) ?? 'Post'} draft`,
      '',
      ...postLines(item),
      ...item.replies.flatMap((reply, replyIndex) => [
        `#### Reply ${replyIndex + 1}`,
        '',
        ...postLines(reply),
      ]),
    ]),
    ...(preview.items.length === 0 ? ['No drafts to show.', ''] : []),
    ...(hasMedia
      ? ['Media links expire. Read this page again for fresh ones.', '']
      : []),
    '## How to claim',
    '',
    inviteClaimInstructions(preview.isClaimable),
    '',
    `Page: <${pageUrl}>`,
    '',
  ].join('\n');
}
