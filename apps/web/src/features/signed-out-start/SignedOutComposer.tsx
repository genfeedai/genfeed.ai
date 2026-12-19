'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Textarea } from '@ui/primitives/textarea';
import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import { ArrowUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { KeyboardEvent } from 'react';
import type { SignedOutComposerProps } from './props/signed-out-start.props';

const COMPOSER_MAX_HEIGHT = 200;

export default function SignedOutComposer({
  onChange,
  onSend,
  textareaRef,
  value,
}: SignedOutComposerProps) {
  const t = useTranslations('common.signedOutStart');

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      onSend();
    }
  }

  return (
    <PromptBarComposer bodyClassName="flex items-end gap-2" density="compact">
      <Textarea
        aria-label={t('messageLabel')}
        className="ph-no-capture ph-mask min-w-0 flex-1 px-2 py-1.5"
        maxHeight={COMPOSER_MAX_HEIGHT}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t('messagePlaceholder')}
        textareaRef={textareaRef}
        value={value}
        variant="bare"
      />
      <Button
        ariaLabel={t('send')}
        icon={<ArrowUp aria-hidden="true" className="size-4" />}
        isDisabled={!value.trim()}
        onClick={onSend}
        size={ButtonSize.ICON}
        variant={ButtonVariant.DEFAULT}
        withWrapper={false}
      />
    </PromptBarComposer>
  );
}
