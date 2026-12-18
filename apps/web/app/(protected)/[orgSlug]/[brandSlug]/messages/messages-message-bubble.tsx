'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { Check, LinkIcon, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { MessagesMessageBubbleProps } from '@/features/messages/props/messages-message-bubble.props';
import {
  formatMessageTime,
  getMessageProvenanceSummary,
} from './messages-page.helpers';

export default function MessagesMessageBubble({
  busyAction,
  canAttachReference,
  canWrite,
  isReferenced,
  message,
  onApproveDraft,
  onRejectDraft,
  onToggleReference,
}: MessagesMessageBubbleProps) {
  const translate = useTranslations('common.messages');
  const isOutbound = message.direction === 'outbound';
  const isDraft = isOutbound && message.status === 'draft';
  const provenanceSummary = getMessageProvenanceSummary(message);
  // A delivered message needs no status word; only a draft or a failure does.
  const showStatus = message.status !== 'sent' && message.status !== 'received';

  return (
    <div className={cn('flex', isOutbound ? 'justify-end' : 'justify-start')}>
      {/* ui-guard-allow:hand-built-card -- a chat bubble, aligned by direction; not a content card */}
      <div
        className={cn(
          'max-w-[78%] rounded border px-3 py-2',
          isOutbound
            ? 'border-primary/20 bg-primary/10 text-foreground'
            : 'border-border bg-tertiary text-foreground',
        )}
      >
        <Text
          as="div"
          variant="eyebrow"
          className="mb-1 flex items-center gap-2"
        >
          <span>{isOutbound ? 'Manager' : message.senderName || 'Sender'}</span>
          <span>{formatMessageTime(message.createdAt)}</span>
          {showStatus ? <span>{message.status}</span> : null}
        </Text>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">
          {message.body}
        </p>
        {provenanceSummary ? (
          <p className="mt-2 text-2xs text-muted-foreground">
            {provenanceSummary}
          </p>
        ) : null}
        {isDraft ? (
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button
              ariaLabel={translate('actions.approve')}
              icon={<Check className="size-4" />}
              isDisabled={!canWrite || Boolean(busyAction)}
              isLoading={busyAction === `approve:${message.id}`}
              onClick={() => onApproveDraft(message.id)}
              size={ButtonSize.ICON}
              tooltip={translate('actions.approve')}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            />
            <Button
              ariaLabel={translate('actions.reject')}
              icon={<X className="size-4" />}
              isDisabled={!canWrite || Boolean(busyAction)}
              isLoading={busyAction === `reject:${message.id}`}
              onClick={() => onRejectDraft(message.id)}
              size={ButtonSize.ICON}
              tooltip={translate('actions.reject')}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </div>
        ) : null}
        {onToggleReference ? (
          <div className="mt-2 flex justify-end">
            <Button
              ariaLabel={
                isReferenced
                  ? translate('agent.removeMessage')
                  : translate('agent.attachMessage')
              }
              icon={<LinkIcon className="size-3.5" />}
              isDisabled={!canAttachReference}
              onClick={() => onToggleReference(message)}
              size={ButtonSize.ICON}
              tooltip={
                isReferenced
                  ? translate('agent.removeMessage')
                  : translate('agent.askMessage')
              }
              variant={
                isReferenced ? ButtonVariant.SECONDARY : ButtonVariant.GHOST
              }
              withWrapper={false}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
