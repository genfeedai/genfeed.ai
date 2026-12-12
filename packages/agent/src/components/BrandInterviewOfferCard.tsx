import { useAgentUiActionRequest } from '@genfeedai/agent/hooks/use-agent-ui-action-request';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import {
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Sparkles } from 'lucide-react';
import { type ReactElement, useCallback } from 'react';

interface BrandInterviewOfferCardProps {
  action: AgentUiActionOf<'brand_interview_offer_card'>;
  onUiAction?: AgentUiActionHandler;
}

export function BrandInterviewOfferCard({
  action,
  onUiAction,
}: BrandInterviewOfferCardProps): ReactElement {
  const request = useAgentUiActionRequest(onUiAction);

  const data = action.data ?? {};
  const completenessScore =
    typeof data.completenessScore === 'number' ? data.completenessScore : null;
  const currentQuestion =
    data.currentQuestion &&
    typeof data.currentQuestion === 'object' &&
    'questionText' in (data.currentQuestion as Record<string, unknown>)
      ? (data.currentQuestion as { questionText: string })
      : null;

  const startCta = action.ctas?.find((cta) => cta.action === 'start_interview');

  const phase = startCta?.action
    ? request.getPhase(startCta.action, startCta.payload)
    : 'idle';
  const isStarting = phase === 'running' || phase === 'awaiting';
  const isStarted = phase === 'completed';

  const handleStart = useCallback(async () => {
    if (!startCta?.action || !onUiAction || isStarting || isStarted) {
      return;
    }
    await request.submit(startCta.action, startCta.payload);
  }, [
    isStarted,
    isStarting,
    onUiAction,
    request,
    startCta?.action,
    startCta?.payload,
  ]);

  if (isStarted) {
    return (
      <Alert className="my-2" variant="success">
        Interview started.
      </Alert>
    );
  }

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">
          {action.title || 'Brand Context Interview'}
        </h3>
      </div>

      {action.description ? (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      ) : null}

      {completenessScore !== null ? (
        <Card
          className="mb-3"
          gap={CardGap.NONE}
          padding={CardPadding.SM}
          variant={CardVariant.INSET}
        >
          <p className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
            Current completeness
          </p>
          <p className="mt-1 text-sm font-semibold text-foreground">
            {completenessScore}%
          </p>
        </Card>
      ) : null}

      {currentQuestion ? (
        <Card
          className="mb-3"
          gap={CardGap.NONE}
          padding={CardPadding.SM}
          variant={CardVariant.INSET}
        >
          <p className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
            First question
          </p>
          <p className="mt-1 text-sm text-foreground">
            {currentQuestion.questionText}
          </p>
        </Card>
      ) : null}

      {startCta?.action ? (
        <Button
          variant={ButtonVariant.DEFAULT}
          isDisabled={isStarting}
          isLoading={isStarting}
          onClick={() => {
            void handleStart();
          }}
          icon={<Sparkles className="size-4" />}
          className="mt-4 w-full justify-center"
        >
          {isStarting ? 'Starting...' : (startCta.label ?? 'Start interview')}
        </Button>
      ) : null}
    </Card>
  );
}
