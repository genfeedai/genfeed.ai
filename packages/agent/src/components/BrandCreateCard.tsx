import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { ButtonVariant, CardGap, CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
import { Sparkles } from 'lucide-react';
import { type ReactElement, useCallback, useState } from 'react';

interface BrandCreateCardProps {
  action: AgentUiActionOf<'brand_create_card'>;
  onCreate?: (payload: {
    name: string;
    description: string;
  }) => void | Promise<void>;
}

export function BrandCreateCard({
  action,
  onCreate,
}: BrandCreateCardProps): ReactElement {
  const [name, setName] = useState(action.brandName ?? '');
  const [description, setDescription] = useState(action.brandDescription ?? '');
  const [isCreated, setIsCreated] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = useCallback(async () => {
    if (!name.trim() || isCreating) {
      return;
    }

    setError(null);
    setIsCreating(true);
    try {
      await onCreate?.({ description, name });
      setIsCreated(true);
    } catch {
      // Keep the form editable so the user can retry after a failed create.
      setError('Could not create brand. Please try again.');
    } finally {
      setIsCreating(false);
    }
  }, [name, description, isCreating, onCreate]);

  if (isCreated) {
    return (
      <Alert className="my-2" variant="success">
        Brand &quot;{name}&quot; created
      </Alert>
    );
  }

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || 'Create Brand'}
        </h3>
      </div>

      {action.description && (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      )}

      <div className="flex flex-col gap-1.5 mb-3">
        <Label
          className="text-2xs uppercase tracking-label text-muted-foreground"
          htmlFor="brand-create-name"
        >
          Brand Name
        </Label>
        <Input
          id="brand-create-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Enter brand name..."
        />
      </div>

      <div className="flex flex-col gap-1.5 mb-3">
        <Label
          className="text-2xs uppercase tracking-label text-muted-foreground"
          htmlFor="brand-create-description"
        >
          Description
        </Label>
        <Textarea
          id="brand-create-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          placeholder="Describe your brand..."
          className="resize-none"
        />
      </div>

      {error && (
        <InlineMessage size="xs" tone="error" className="mb-3">
          {error}
        </InlineMessage>
      )}

      <Button
        variant={ButtonVariant.DEFAULT}
        onClick={handleCreate}
        isDisabled={!name.trim() || isCreating}
        isLoading={isCreating}
        icon={<Sparkles className="size-4" />}
        className="w-full justify-center"
      >
        {isCreating ? 'Creating…' : 'Create Brand'}
      </Button>
    </Card>
  );
}
