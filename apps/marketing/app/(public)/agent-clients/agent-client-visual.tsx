import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import type { AgentClientVisualProps } from '@props/agent-client.props';
import { WindowFrame } from '@ui/primitives/window-frame';
import { Text } from '@ui/typography/text';
import AgentClientLogo from '@web-components/content/AgentClientLogo';
import { getAgentClientsCopy } from '@website-src/i18n/copy/agent-clients';
import { DEFAULT_MARKETING_LOCALE } from '@website-src/i18n/locale-codes';
import { ArrowRight, Check, ImageIcon, Video } from 'lucide-react';
import Image from 'next/image';

export default function AgentClientVisual({
  client,
  channelName,
  locale = DEFAULT_MARKETING_LOCALE,
}: AgentClientVisualProps): React.ReactElement {
  const { visual } = getAgentClientsCopy(locale);

  return (
    <WindowFrame
      className="w-full max-w-2xl"
      isMonument
      label={
        <span className="flex items-center gap-2">
          <AgentClientLogo className="size-4" client={client} />
          {client.name}
          <ArrowRight aria-hidden className="size-3.5" />
          Genfeed
        </span>
      }
      trailing={<Text variant="meta">{visual.preview}</Text>}
    >
      <div className="relative aspect-[3/2]">
        <Image
          alt={visual.alt}
          className="object-cover object-left-top outline-media"
          fill
          preload
          sizes="(min-width: 1024px) 55vw, 100vw"
          src={cdnAsset('/assets/site/products/agent.webp')}
        />
      </div>
      <div className="grid grid-cols-3 gap-3 border-t border-border px-5 py-4 text-xs leading-5 text-muted-foreground">
        <span className="flex items-center gap-2">
          <ImageIcon aria-hidden className="size-4 shrink-0 text-foreground" />
          {visual.brandContext}
        </span>
        <span className="flex items-center gap-2">
          <Video aria-hidden className="size-4 shrink-0 text-foreground" />
          {visual.creativeTools}
        </span>
        <span className="flex items-center gap-2">
          <Check aria-hidden className="size-4 shrink-0 text-foreground" />
          {channelName ?? visual.workspace}
        </span>
      </div>
    </WindowFrame>
  );
}
