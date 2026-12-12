import { useAgentUiActionRequest } from '@genfeedai/agent/hooks/use-agent-ui-action-request';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Megaphone, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useCallback, useMemo } from 'react';

interface BrandVoiceProfileCardProps {
  action: AgentUiActionOf<'brand_voice_profile_card'>;
  onUiAction?: AgentUiActionHandler;
}

function readStringList(value: unknown, fallback?: string[]): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }

  return fallback ?? [];
}

export function BrandVoiceProfileCard({
  action,
  onUiAction,
}: BrandVoiceProfileCardProps): ReactElement {
  const translate = useTranslations('agent.brandVoiceProfileCard');
  const request = useAgentUiActionRequest(onUiAction);
  const profile = useMemo(() => {
    const data = action.data ?? {};
    const rawProfile =
      data.voiceProfile && typeof data.voiceProfile === 'object'
        ? (data.voiceProfile as Record<string, unknown>)
        : {};
    return {
      approvedHooks: readStringList(rawProfile.approvedHooks, []),
      audience: readStringList(rawProfile.audience, []),
      bannedPhrases: readStringList(rawProfile.bannedPhrases, []),
      canonicalSource:
        typeof rawProfile.canonicalSource === 'string'
          ? rawProfile.canonicalSource
          : '',
      doNotSoundLike: readStringList(rawProfile.doNotSoundLike, []),
      exemplarTexts: readStringList(rawProfile.exemplarTexts, []),
      messagingPillars: readStringList(rawProfile.messagingPillars, []),
      sampleOutput:
        typeof rawProfile.sampleOutput === 'string'
          ? rawProfile.sampleOutput
          : '',
      style: typeof rawProfile.style === 'string' ? rawProfile.style : '',
      tone: typeof rawProfile.tone === 'string' ? rawProfile.tone : '',
      values: readStringList(rawProfile.values, []),
      writingRules: readStringList(rawProfile.writingRules, []),
    };
  }, [action.data]);

  const approveCta = action.ctas?.find((cta) => cta.action);
  const phase = approveCta?.action
    ? request.getPhase(approveCta.action, approveCta.payload)
    : 'idle';
  const hasSaved = phase === 'completed' || action.status === 'completed';
  const isInFlight = phase === 'running' || phase === 'awaiting';
  const failure =
    phase === 'failed' && approveCta?.action
      ? request.getError(approveCta.action, approveCta.payload)
      : null;

  const handleApprove = useCallback(async () => {
    if (!approveCta?.action || !onUiAction || isInFlight || hasSaved) {
      return;
    }
    const outcome = await request.submit(approveCta.action, approveCta.payload);
    if (outcome === true) {
      useAgentChatStore.getState().setUiActionStatus(action.id, 'completed');
    }
  }, [
    action.id,
    approveCta?.action,
    approveCta?.payload,
    hasSaved,
    isInFlight,
    onUiAction,
    request,
  ]);

  if (hasSaved) {
    return (
      <Alert className="my-2" variant="success">
        Brand voice saved to this brand.
      </Alert>
    );
  }

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Megaphone className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">
          {action.title || 'Brand Voice Draft'}
        </h3>
      </div>

      {action.description ? (
        <p className="mb-4 text-xs text-muted-foreground">
          {action.description}
        </p>
      ) : null}

      <div className="grid gap-3">
        {[
          { label: 'Tone', value: profile.tone || 'Not set' },
          { label: 'Style', value: profile.style || 'Not set' },
          {
            label: 'Voice Source',
            value: profile.canonicalSource || 'Not set',
          },
          {
            label: 'Audience',
            value: profile.audience.join(', ') || 'Not set',
          },
          {
            label: 'Messaging Pillars',
            value: profile.messagingPillars.join(', ') || 'Not set',
          },
          {
            label: 'Approved Hooks',
            value: profile.approvedHooks.join(', ') || 'Not set',
          },
          {
            label: 'Core Values',
            value: profile.values.join(', ') || 'Not set',
          },
          {
            label: 'Banned Phrases',
            value: profile.bannedPhrases.join(', ') || 'Not set',
          },
          {
            label: 'Avoid',
            value: profile.doNotSoundLike.join(', ') || 'Not set',
          },
          {
            label: 'Writing Rules',
            value: profile.writingRules.join(', ') || 'Not set',
          },
          {
            label: 'Exemplars',
            value: profile.exemplarTexts.join(', ') || 'Not set',
          },
        ].map(({ label, value }) => (
          <Card
            gap={CardGap.NONE}
            key={label}
            padding={CardPadding.SM}
            variant={CardVariant.INSET}
          >
            <p className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
              {label}
            </p>
            <p className="mt-1 text-sm text-foreground">{value}</p>
          </Card>
        ))}

        <Card
          gap={CardGap.NONE}
          padding={CardPadding.SM}
          variant={CardVariant.INSET}
        >
          <p className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
            Sample Output
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">
            {profile.sampleOutput || 'Not set'}
          </p>
        </Card>
      </div>

      {approveCta?.action ? (
        <Button
          variant={ButtonVariant.DEFAULT}
          isDisabled={isInFlight}
          isLoading={isInFlight}
          onClick={() => {
            void handleApprove();
          }}
          icon={<Sparkles className="size-4" />}
          className="mt-4 w-full justify-center"
        >
          {isInFlight ? 'Saving...' : approveCta.label}
        </Button>
      ) : null}
      {phase === 'awaiting' ? (
        <InlineMessage size="xs" tone="muted" className="mt-2">
          {translate('awaitingResult')}
        </InlineMessage>
      ) : null}
      {failure ? (
        <InlineMessage size="xs" tone="error" className="mt-2">
          {failure}
        </InlineMessage>
      ) : null}
    </Card>
  );
}
