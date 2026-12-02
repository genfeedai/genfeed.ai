import type { AgentClientVisualProps } from '@props/agent-client.props';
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
    <figure className="w-full max-w-2xl overflow-hidden rounded-2xl border border-foreground/10 bg-card">
      <div className="flex items-center justify-between gap-4 border-b border-foreground/10 px-5 py-4 text-sm text-foreground/80">
        <span className="flex items-center gap-3 font-semibold text-foreground">
          <AgentClientLogo client={client} />
          {client.name}
          <ArrowRight aria-hidden className="size-4 text-foreground/50" />
          Genfeed
        </span>
        <span className="text-xs">{visual.preview}</span>
      </div>
      <div className="relative aspect-[3/2]">
        <Image
          alt={visual.alt}
          className="object-cover object-left-top"
          fill
          preload
          sizes="(min-width: 1024px) 55vw, 100vw"
          src="/products/agent.webp"
        />
      </div>
      <figcaption className="grid grid-cols-3 gap-3 border-t border-foreground/10 px-5 py-4 text-xs leading-5 text-foreground/80">
        <span className="flex items-center gap-2">
          <ImageIcon aria-hidden className="size-4 shrink-0" />
          {visual.brandContext}
        </span>
        <span className="flex items-center gap-2">
          <Video aria-hidden className="size-4 shrink-0" />
          {visual.creativeTools}
        </span>
        <span className="flex items-center gap-2">
          <Check aria-hidden className="size-4 shrink-0" />
          {channelName ?? visual.workspace}
        </span>
      </figcaption>
    </figure>
  );
}
