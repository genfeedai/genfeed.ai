import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
import { Check, FastForward, MessageSquare, Pencil } from 'lucide-react';
import { type ReactElement, useCallback, useState } from 'react';

interface EngagementOpportunityCardProps {
  action: AgentUiActionOf<'engagement_opportunity_card'>;
  onApprove?: (reply: string) => void;
  onEdit?: (reply: string) => void;
  onSkip?: () => void;
}

export function EngagementOpportunityCard({
  action,
  onApprove,
  onEdit,
  onSkip,
}: EngagementOpportunityCardProps): ReactElement {
  const originalPost = action.originalPost;
  const [reply, setReply] = useState(action.draftReply ?? '');
  const [acted, setActed] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  const handleApprove = useCallback(() => {
    onApprove?.(reply);
    setActed(true);
  }, [reply, onApprove]);

  const handleEdit = useCallback(() => {
    if (isEditing) {
      onEdit?.(reply);
      setIsEditing(false);
    } else {
      setIsEditing(true);
    }
  }, [isEditing, reply, onEdit]);

  const handleSkip = useCallback(() => {
    onSkip?.();
    setActed(true);
  }, [onSkip]);

  if (acted) {
    return (
      <Alert className="my-2" variant="success">
        Response handled
      </Alert>
    );
  }

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <MessageSquare className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || 'Engagement Opportunity'}
        </h3>
      </div>

      {action.description && (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      )}

      {originalPost && (
        <Card
          className="mb-3"
          gap={CardGap.SM}
          padding={CardPadding.SM}
          variant={CardVariant.INSET}
        >
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-foreground">
              {originalPost.author}
            </span>
            {originalPost.platform && (
              <span className="text-2xs text-muted-foreground">
                on {originalPost.platform}
              </span>
            )}
          </div>
          <p className="line-clamp-3 text-xs text-muted-foreground">
            {originalPost.content}
          </p>
        </Card>
      )}

      <div className="flex flex-col gap-1.5 mb-3">
        <Label
          htmlFor="engagement-reply"
          className="text-2xs uppercase tracking-label text-muted-foreground"
        >
          Draft Reply
        </Label>
        {isEditing ? (
          <Textarea
            id="engagement-reply"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            rows={3}
            className="w-full resize-none"
          />
        ) : (
          <Card padding={CardPadding.SM} variant={CardVariant.BORDERED}>
            <p className="text-sm text-foreground">
              {reply || 'No draft reply provided'}
            </p>
          </Card>
        )}
      </div>

      <div className="flex gap-2">
        <Button
          variant={ButtonVariant.SUCCESS}
          size={ButtonSize.SM}
          onClick={handleApprove}
          isDisabled={!reply.trim()}
          className="flex-1"
        >
          <Check className="size-3.5" />
          Approve
        </Button>
        <Button
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.SM}
          onClick={handleEdit}
          className="flex-1"
        >
          <Pencil className="size-3.5" />
          {isEditing ? 'Save' : 'Edit'}
        </Button>
        <Button
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.SM}
          onClick={handleSkip}
          className="flex-1"
        >
          <FastForward className="size-3.5" />
          Skip
        </Button>
      </div>
    </Card>
  );
}
