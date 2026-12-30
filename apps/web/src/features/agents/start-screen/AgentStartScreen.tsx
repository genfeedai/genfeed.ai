'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useTranslations } from 'next-intl';
import type { AgentStartScreenProps } from '@/features/agents/props/agent-start-screen.props';
import { AgentStartScreenView } from './AgentStartScreenView';
import { useAgentStartMedia } from './use-agent-start-media';
import { useAgentStartTechniques } from './use-agent-start-techniques';

/**
 * The start screen of a signed-in conversation: the brand's own outputs and
 * current trends come before the samples. It leaves with the first message.
 */
export function AgentStartScreen({ onSend }: AgentStartScreenProps) {
  const translate = useTranslations('common.agentWorkspace.start');
  const { href } = useOrgUrl();
  const { isLoading, outputs, trends } = useAgentStartMedia();
  const techniques = useAgentStartTechniques();

  return (
    <AgentStartScreenView
      brandPictures={[
        ...outputs.map(({ aspectRatio, id, pictureUrl, prompt, videoUrl }) => ({
          aspectRatio,
          id: `output-${id}`,
          label: prompt,
          pictureUrl,
          prompt,
          videoUrl,
        })),
        ...trends.map(({ aspectRatio, focus, id, pictureUrl, topic }) => {
          const prompt = translate('trendPrompt', { topic });
          return {
            aspectRatio,
            focus,
            id: `trend-${id}`,
            label: prompt,
            pictureUrl,
            prompt,
          };
        }),
      ]}
      isLoading={isLoading}
      onSend={onSend}
      quickCreateHref={href(APP_ROUTES.STUDIO.PLAYGROUND)}
      techniques={techniques}
    />
  );
}
