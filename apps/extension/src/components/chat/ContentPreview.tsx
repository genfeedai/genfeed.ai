import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import { measurePlatformText } from '@genfeedai/contracts/api-types/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Progress } from '@ui/primitives/progress';
import { type ReactElement, useState } from 'react';
import { useChat } from '~hooks/use-chat';
import type { ChatMessage } from '~models/chat.model';
import { AgentToolsService } from '~services/agent-tools.service';
import { authService } from '~services/auth.service';
import { useBrandStore } from '~store/use-brand-store';
import { useChatStore } from '~store/use-chat-store';
import { usePlatformStore } from '~store/use-platform-store';

interface ContentPreviewProps {
  message: ChatMessage;
}

const PLATFORM_CHAR_LIMITS: Record<string, number> = {
  facebook: 63206,
  instagram: 2200,
  linkedin: 3000,
  reddit: 40000,
  threads: 500,
  tiktok: 2200,
  youtube: 5000,
};

type InsertStatus = 'idle' | 'inserting' | 'inserted' | 'failed';

export function ContentPreview({ message }: ContentPreviewProps): ReactElement {
  const [copied, setCopied] = useState(false);
  const [draftStatus, setDraftStatus] = useState<'idle' | 'saving' | 'saved'>(
    'idle',
  );
  const [draftError, setDraftError] = useState<string | null>(null);
  const brandId = useBrandStore((s) => s.activeBrandId);
  const isGenerating = useChatStore((s) => s.isGenerating);
  const { sendMessage } = useChat();
  const [insertStatus, setInsertStatus] = useState<InsertStatus>('idle');
  const currentPlatform = usePlatformStore((s) => s.currentPlatform);
  const composeBoxAvailable = usePlatformStore((s) => s.composeBoxAvailable);

  const content = message.metadata?.generatedContent ?? message.content;
  const charLimit = currentPlatform
    ? PLATFORM_CHAR_LIMITS[currentPlatform]
    : undefined;
  const xCharacterCount =
    currentPlatform === 'twitter'
      ? measurePlatformText(content, currentPlatform)
      : undefined;

  async function handleCopy() {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleInsert() {
    setInsertStatus('inserting');
    chrome.runtime.sendMessage(
      {
        event: 'RELAY_TO_CONTENT',
        payload: {
          content,
          platform: currentPlatform,
          type: 'INSERT_CONTENT',
        },
      },
      (response) => {
        if (response?.success) {
          setInsertStatus('inserted');
          setTimeout(() => setInsertStatus('idle'), 2500);
        } else {
          setInsertStatus('failed');
          setTimeout(() => setInsertStatus('idle'), 3000);
        }
      },
    );
  }

  function handleRegenerate() {
    const messages = useChatStore.getState().messages;
    const previous = messages
      .slice(
        0,
        messages.findIndex((item) => item.id === message.id),
      )
      .findLast((item) => item.role === 'user');
    void sendMessage(
      'Regenerate the previous response with a different approach',
      previous?.metadata?.artifactReferences,
    );
  }

  async function handleSaveDraft() {
    if (!currentPlatform || !brandId) return;
    setDraftStatus('saving');
    setDraftError(null);
    try {
      const token = await authService.getToken();
      if (!token) throw new Error('Sign in to save a draft.');
      await new AgentToolsService(token).saveDraft(
        content,
        currentPlatform,
        'Extension draft',
        brandId,
      );
      setDraftStatus('saved');
    } catch (error) {
      setDraftStatus('idle');
      setDraftError(
        error instanceof Error ? error.message : 'Could not save draft.',
      );
    }
  }

  return (
    <div className="space-y-2">
      {message.metadata?.generatedContent ? (
        <p className="text-sm leading-relaxed">{message.content}</p>
      ) : null}

      <Card
        gap={CardGap.NONE}
        padding={CardPadding.SM}
        variant={CardVariant.BORDERED}
      >
        <p className="whitespace-pre-wrap text-sm text-foreground">{content}</p>

        {/* X has no length target: the weighted count is information only. */}
        {xCharacterCount !== undefined && (
          <InlineMessage
            as="span"
            className="mt-2 block"
            role="none"
            size="xs"
            tone="muted"
          >
            {xCharacterCount} characters
          </InlineMessage>
        )}

        {charLimit && (
          <div className="mt-2 flex items-center gap-1">
            <Progress
              aria-label={`${content.length} of ${charLimit} characters`}
              className="flex-1"
              size="xs"
              tone={content.length > charLimit ? 'destructive' : 'primary'}
              value={Math.min((content.length / charLimit) * 100, 100)}
            />
            <InlineMessage
              as="span"
              role="none"
              size="xs"
              tone={content.length > charLimit ? 'error' : 'muted'}
            >
              {content.length}/{charLimit}
            </InlineMessage>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size={ButtonSize.XS}
            type="button"
            variant={ButtonVariant.SECONDARY}
            onClick={handleCopy}
          >
            {copied ? 'Copied!' : 'Copy'}
          </Button>

          {composeBoxAvailable && insertStatus !== 'inserted' && (
            <Button
              size={ButtonSize.XS}
              type="button"
              variant={ButtonVariant.DEFAULT}
              onClick={handleInsert}
              disabled={insertStatus === 'inserting'}
            >
              {insertStatus === 'inserting' ? 'Inserting...' : 'Insert'}
            </Button>
          )}

          {insertStatus === 'inserted' && (
            <InlineMessage as="span" size="xs" tone="success">
              Inserted
            </InlineMessage>
          )}

          {insertStatus === 'failed' && (
            <InlineMessage as="span" size="xs" tone="error">
              Insert failed
            </InlineMessage>
          )}

          {currentPlatform ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              isDisabled={!brandId || draftStatus !== 'idle'}
              onClick={() => void handleSaveDraft()}
            >
              {draftStatus === 'saved'
                ? 'Saved'
                : draftStatus === 'saving'
                  ? 'Saving…'
                  : 'Save draft'}
            </Button>
          ) : null}
          <Button
            size={ButtonSize.XS}
            type="button"
            variant={ButtonVariant.SECONDARY}
            onClick={handleRegenerate}
            isDisabled={isGenerating}
          >
            Regenerate
          </Button>
        </div>
        {draftError ? (
          <InlineMessage className="mt-2" size="xs" tone="error">
            {draftError}
          </InlineMessage>
        ) : null}
      </Card>
    </div>
  );
}
