import { LazySafeMarkdown } from '@genfeedai/agent/components/LazySafeMarkdown';
import { AGENT_ASSISTANT_PROSE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type { AgentProposedPlan } from '@genfeedai/agent/models/agent-chat.model';
import {
  getProposedPlanSteps,
  getProposedPlanSummary,
  hasProposedPlanBody,
  isProposedPlanAwaitingApproval,
} from '@genfeedai/agent/utils/proposed-plan.util';
import { ButtonSize, ButtonVariant, CardVariant } from '@genfeedai/contracts';
import type { AgentUiActionOutcome } from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Textarea } from '@ui/primitives/textarea';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, type ReactNode, useState } from 'react';

export interface AgentPlanDecision {
  /** A decision is being sent; both actions lock. */
  isBusy: boolean;
  onApprove: () => void | Promise<void>;
  /** Resolves to false when the request was not accepted, so the note stays. */
  onRequestChanges: (
    revisionNote: string,
  ) => AgentUiActionOutcome | Promise<AgentUiActionOutcome>;
}

interface AgentPlanCardProps {
  /** Right-aligned actions under the plan, e.g. creating follow-up tasks. */
  actions?: ReactNode;
  /** Approve or revise the plan; only shown while it awaits approval. */
  decision?: AgentPlanDecision;
  footerMessage?: string | null;
  plan: AgentProposedPlan;
  /**
   * `dock` attaches to the prompt bar while the plan waits on a decision: its
   * body scrolls so a long plan never pushes the prompt bar off screen, and it
   * folds to one line that keeps the decision in reach.
   */
  placement?: 'dock' | 'thread';
}

/**
 * The plan that waits on a decision docks on the prompt bar; once it is
 * decided (or replaced) it reads in the conversation where it was proposed.
 */
export function isPlanAwaitingDecision(
  plan: AgentProposedPlan | null | undefined,
  decision: AgentPlanDecision | undefined,
): boolean {
  return Boolean(decision) && isProposedPlanAwaitingApproval(plan);
}

/** What the agent is told when an empty plan is sent back for a new draft. */
export const EMPTY_PLAN_REVISION_NOTE =
  'The plan came back empty. Draft the full plan again for the same request.';

function getStatusBadgeVariant(
  status: AgentProposedPlan['status'],
): 'secondary' | 'success' | 'warning' {
  switch (status) {
    case 'approved':
      return 'success';
    case 'draft':
    case 'superseded':
      return 'secondary';
    default:
      return 'warning';
  }
}

/**
 * A plan the agent proposed. Request changes opens a note field in the card
 * itself.
 */
export function AgentPlanCard({
  actions,
  decision,
  footerMessage = null,
  placement = 'thread',
  plan,
}: AgentPlanCardProps): ReactElement {
  const translate = useTranslations('agent.plan');
  const [isRevising, setIsRevising] = useState(false);
  const [revisionNote, setRevisionNote] = useState('');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const steps = getProposedPlanSteps(plan);
  const content = plan.content?.trim() ?? '';
  const explanation = plan.explanation?.trim() ?? '';
  const status = plan.status ?? 'awaiting_approval';
  const statusLabels = {
    approved: translate('statusApproved'),
    awaiting_approval: translate('statusAwaitingApproval'),
    draft: translate('statusDraft'),
    superseded: translate('statusSuperseded'),
  } as const;
  const isDecisionOpen =
    Boolean(decision) &&
    status === 'awaiting_approval' &&
    hasProposedPlanBody(plan);
  const trimmedNote = revisionNote.trim();
  // A plan with nothing in it cannot be approved (the server refuses it), so
  // the only way forward is to have the agent draft it again. Without this the
  // thread sat in "Needs you" behind a card with no action.
  const isEmptyPlanAwaiting =
    Boolean(decision) &&
    status === 'awaiting_approval' &&
    !hasProposedPlanBody(plan);

  const isDocked = placement === 'dock';
  // Only a docked plan folds; the note field needs the open card.
  const isFolded = isDocked && isCollapsed && !isRevising;

  const statusBadge = (
    <Badge variant={getStatusBadgeVariant(status)}>
      {statusLabels[status]}
    </Badge>
  );

  const planBody = (
    <>
      {explanation ? (
        <p className="mt-3 text-sm leading-6 text-foreground/80">
          {explanation}
        </p>
      ) : null}

      {content ? (
        <LazySafeMarkdown
          className={cn(
            'mt-3 min-w-0 max-w-full break-words [overflow-wrap:anywhere]',
            AGENT_ASSISTANT_PROSE_CLASS,
          )}
          content={content}
        />
      ) : steps.length > 0 ? (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm leading-6 text-foreground/80">
          {steps.map((step) => (
            <li key={step.id}>{step.label}</li>
          ))}
        </ol>
      ) : null}

      {!hasProposedPlanBody(plan) ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {translate('empty')}
        </p>
      ) : null}
    </>
  );

  const draftAgainButton = decision ? (
    <Button
      isDisabled={decision.isBusy}
      label={translate('draftAgain')}
      onClick={() => {
        void decision.onRequestChanges(EMPTY_PLAN_REVISION_NOTE);
      }}
      size={ButtonSize.SM}
      variant={ButtonVariant.DEFAULT}
      withWrapper={false}
    />
  ) : null;

  const decisionButtons = decision ? (
    <>
      <Button
        isDisabled={decision.isBusy}
        label={translate('requestChanges')}
        onClick={() => {
          setIsCollapsed(false);
          setIsRevising(true);
        }}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      />
      <Button
        isDisabled={decision.isBusy}
        label={translate('approve')}
        onClick={() => {
          void decision.onApprove();
        }}
        size={ButtonSize.SM}
        variant={ButtonVariant.DEFAULT}
        withWrapper={false}
      />
    </>
  ) : null;

  const decisionGroup =
    decision && isDecisionOpen ? (
      <div
        aria-label={translate('decisionLabel')}
        className="mt-3 flex flex-col gap-2"
        data-testid="agent-plan-decision"
        role="group"
      >
        {isRevising ? (
          <Textarea
            aria-label={translate('revisePlaceholder')}
            isDisabled={decision.isBusy}
            onChange={(event) => setRevisionNote(event.target.value)}
            placeholder={translate('revisePlaceholder')}
            rows={3}
            value={revisionNote}
          />
        ) : null}
        <div className="flex justify-end gap-2">
          {isRevising ? (
            <>
              <Button
                isDisabled={decision.isBusy}
                label={translate('cancel')}
                onClick={() => {
                  setIsRevising(false);
                  setRevisionNote('');
                }}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              />
              <Button
                isDisabled={decision.isBusy || !trimmedNote}
                label={translate('sendChanges')}
                onClick={() => {
                  void Promise.resolve(
                    decision.onRequestChanges(trimmedNote),
                  ).then((isAccepted) => {
                    if (isAccepted === false) {
                      return;
                    }
                    setIsRevising(false);
                    setRevisionNote('');
                  });
                }}
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              />
            </>
          ) : (
            decisionButtons
          )}
        </div>
      </div>
    ) : null;

  const footer = (
    <>
      {decision && isEmptyPlanAwaiting ? (
        <div className="mt-3 flex justify-end">{draftAgainButton}</div>
      ) : null}
      {decisionGroup}
      {actions ? <div className="mt-3 flex justify-end">{actions}</div> : null}
      {footerMessage ? (
        <p className="mt-2 text-right text-xs text-muted-foreground">
          {footerMessage}
        </p>
      ) : null}
    </>
  );

  if (isDocked) {
    const toggleLabel = translate(isFolded ? 'showPlan' : 'hidePlan');
    const summary = getProposedPlanSummary(plan);

    // Tucked under the prompt bar like a pending question: the bottom edge
    // sits behind the composer so the two read as one surface.
    return (
      <div
        className="relative z-0 mx-auto -mb-3 w-[calc(100%-1rem)]"
        data-testid="agent-plan-dock"
      >
        <section
          aria-label={translate('title')}
          className="overflow-hidden rounded-t-2xl border border-b-0 border-border bg-card pb-4 shadow-sm"
          data-collapsed={isFolded ? 'true' : 'false'}
          data-placement={placement}
          data-testid="agent-plan-card"
        >
          <div className="flex min-w-0 items-center gap-2 px-4 pt-2 pb-1">
            <h3 className="shrink-0 text-sm font-semibold text-foreground">
              {translate('title')}
            </h3>
            {statusBadge}
            <span
              className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
              data-testid="agent-plan-summary"
            >
              {isFolded ? summary : null}
            </span>
            {isFolded && decision && isDecisionOpen ? (
              <div
                aria-label={translate('decisionLabel')}
                className="flex shrink-0 items-center gap-2"
                data-testid="agent-plan-decision"
                role="group"
              >
                {decisionButtons}
              </div>
            ) : null}
            {isFolded && isEmptyPlanAwaiting ? draftAgainButton : null}
            <Button
              aria-expanded={!isFolded}
              ariaLabel={toggleLabel}
              className="shrink-0"
              icon={
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 transition-transform duration-150',
                    isFolded && 'rotate-180',
                  )}
                />
              }
              // The note field needs the open card; folding waits for it.
              isDisabled={isRevising}
              onClick={() => setIsCollapsed((current) => !current)}
              size={ButtonSize.MICRO}
              data-testid="agent-plan-toggle"
              tooltip={toggleLabel}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </div>

          {isFolded ? null : (
            <div className="px-4 pb-1">
              <div className="max-h-[min(40dvh,22rem)] overflow-y-auto overscroll-contain [&>:first-child]:mt-1">
                {planBody}
              </div>
              {footer}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <Card
      variant={CardVariant.BORDERED}
      as="section"
      className="my-3 min-w-0"
      aria-label={translate('title')}
      data-placement={placement}
      data-testid="agent-plan-card"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-foreground">
          {translate('title')}
        </h3>
        {statusBadge}
      </div>
      {planBody}
      {footer}
    </Card>
  );
}
