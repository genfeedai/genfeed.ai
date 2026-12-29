import { MCP_PAGE_COPY as copy } from '@data/mcp-page-copy.data';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Badge } from '@ui/primitives/badge';
import { WindowFrame } from '@ui/primitives/window-frame';
import { Text } from '@ui/typography/text';
import { HOME_TREND_ADS } from '@web-components/home/_assets';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import Image from 'next/image';

/** One request and the draft it leaves in Genfeed, with generated media. */
export default function McpDraftExample(): React.ReactElement {
  const { posts } = getHomeCopy('en').product;
  const image = HOME_TREND_ADS[0] ?? '';

  return (
    <WindowFrame
      bodyClassName="flex flex-col gap-5 p-4 sm:p-6"
      className="w-full"
      isMonument
      label="Your agent + Genfeed"
      trailing={<Text variant="meta">Example</Text>}
    >
      <Text
        as="p"
        className="ml-auto max-w-[85%] rounded-2xl bg-tertiary px-4 py-3"
        size="sm"
      >
        {copy.draftPrompt}
      </Text>
      <Text as="p" size="sm">
        {copy.draftReply}
      </Text>
      <article className="overflow-hidden rounded-xl border border-border">
        <div className="flex items-center justify-between gap-3 p-4">
          <span className="flex min-w-0 items-center gap-3">
            <ConnectedAccountAvatar
              account={{
                avatarUrl: image,
                handle: posts.handle,
                name: posts.name,
                platform: 'instagram',
              }}
              isDecorative
            />
            <span className="flex min-w-0 flex-col">
              <Text as="span" size="sm" weight="semibold">
                {posts.name}
              </Text>
              <Text as="span" color="muted" size="xs">
                {posts.handle}
              </Text>
            </span>
          </span>
          <Badge casing="normal" variant="outline">
            Draft
          </Badge>
        </div>
        <div className="relative aspect-[4/5] sm:aspect-[5/4]">
          <Image
            alt="Generated product photo of the Dune serum bottle"
            className="object-cover outline-media"
            fill
            preload
            sizes="(min-width: 1024px) 55vw, 100vw"
            src={image}
          />
        </div>
        <Text as="p" className="p-4" size="sm">
          {posts.text}
        </Text>
      </article>
    </WindowFrame>
  );
}
