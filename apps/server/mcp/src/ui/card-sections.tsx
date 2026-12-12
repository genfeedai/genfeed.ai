import { ButtonVariant } from '@genfeedai/contracts';
import type {
  McpCardAction,
  McpCardFact,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  CardActionButtonsProps,
  FactListProps,
  IssueListProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { FactValue, followUpLabel } from '@mcp/ui/card-parts';
import { trustedAvatarUrl } from '@mcp/ui/card-urls';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionTerm,
} from '@ui/primitives/definition-list';

/** A card's issues, each led by a dot in its severity's colour. */
export function IssueList({ issues }: IssueListProps) {
  if (!issues.length) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {issues.map((issue) => (
        <li
          key={`${issue.severity}-${issue.message}`}
          className="flex items-start gap-2 text-sm"
        >
          <Badge
            aria-hidden="true"
            isDot
            variant={issue.severity === 'error' ? 'destructive' : 'warning'}
            className="mt-1.5"
          />
          <span className="min-w-0 break-words">{issue.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** A fact's avatars load only from a trusted origin, like every other avatar on a card. */
function withTrustedAvatars(
  fact: McpCardFact,
  origins: readonly string[],
): McpCardFact {
  if (!fact.items) return fact;
  return {
    ...fact,
    items: fact.items.map((item) => ({
      ...item,
      account: item.account && {
        ...item.account,
        avatarUrl: trustedAvatarUrl(item.account.avatarUrl, origins),
      },
      avatarUrl: trustedAvatarUrl(item.avatarUrl, origins),
    })),
  };
}

/** A card's labelled facts, compact. */
export function FactList({ facts, origins }: FactListProps) {
  if (!facts.length) return null;
  return (
    <DefinitionList variant="compact" className="facts">
      {facts.map((fact) => (
        <div
          key={fact.label}
          className={
            fact.items?.length
              ? 'flex flex-col gap-1.5'
              : 'flex flex-wrap items-center gap-x-2 gap-y-1'
          }
        >
          <DefinitionTerm className="text-foreground/70">
            {fact.label}
          </DefinitionTerm>
          <DefinitionDetail className="min-w-0 text-sm text-foreground">
            <FactValue fact={withTrustedAvatars(fact, origins)} />
          </DefinitionDetail>
        </div>
      ))}
    </DefinitionList>
  );
}

function actionKey(action: McpCardAction): string {
  if (action.kind === 'select_brand') return `${action.kind}-${action.brandId}`;
  if (action.kind === 'resolve_approval')
    return `${action.kind}-${action.approvalId}-${action.decision}`;
  if (action.kind === 'review_release')
    return `${action.kind}-${action.decision}-${action.indexes?.join('.') ?? 'all'}`;
  return `${action.kind}-${action.label}`;
}

/** Declining, sending back and rejecting never look like the main action. */
function isSecondary(action: McpCardAction): boolean {
  return (
    (action.kind === 'resolve_approval' && action.decision === 'decline') ||
    (action.kind === 'review_release' && action.decision !== 'approve')
  );
}

/** A card's action buttons, one per action. */
export function CardActionButtons({
  actions,
  followUpState,
  isActionPending,
  isSelected = false,
  onAction,
  title,
}: CardActionButtonsProps) {
  if (!actions.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.map((action) => {
        const isBrand = action.kind === 'select_brand';
        return (
          // ui-guard-allow:selection-button -- action button showing a state, not a choice group
          <Button
            key={actionKey(action)}
            variant={
              (isBrand && isSelected) || isSecondary(action)
                ? ButtonVariant.SECONDARY
                : ButtonVariant.DEFAULT
            }
            withWrapper={false}
            isDisabled={
              (isBrand && isSelected) ||
              isActionPending ||
              Boolean(followUpState && followUpState.status !== 'failed')
            }
            aria-pressed={
              action.kind === 'follow_up'
                ? followUpState?.prompt === action.prompt
                : undefined
            }
            ariaLabel={`${action.label} ${title}`}
            onClick={() => onAction(action)}
          >
            {isBrand && isSelected
              ? 'Selected'
              : followUpLabel(action.label, followUpState)}
          </Button>
        );
      })}
    </div>
  );
}
