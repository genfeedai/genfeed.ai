import type {
  FollowUpPublishContext,
  PublishContext,
  ThreadChild,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import type { ChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { cleanYouTubeLinksInText } from '@helpers/utm/youtube-url.helper';

function cleanText<T extends string | null | undefined>(text: T): T | string {
  return text ? cleanYouTubeLinksInText(text) : text;
}

/** Settings carry provider copy too, such as a first comment or a button link. */
function cleanSettings(settings: ChannelTargetSettings): ChannelTargetSettings {
  return Object.fromEntries(
    Object.entries(settings ?? {}).map(([key, value]) => [
      key,
      typeof value === 'string' ? cleanText(value) : value,
    ]),
  );
}

export function cleanPublishContextLinks(
  context: PublishContext,
): PublishContext {
  return {
    ...context,
    post: {
      ...context.post,
      description: cleanText(context.post.description),
      label: cleanText(context.post.label),
    },
    settings: cleanSettings(context.settings),
  };
}

export function cleanFollowUpLinks(
  context: FollowUpPublishContext,
): FollowUpPublishContext {
  return {
    ...context,
    commentary: cleanText(context.commentary),
    settings: cleanSettings(context.settings),
  };
}

export function cleanThreadChildLinks(child: ThreadChild): ThreadChild {
  return { ...child, description: cleanText(child.description) };
}
