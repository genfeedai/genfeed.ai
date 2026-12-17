import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';

export default function PostFieldAiButton({
  field,
  value,
  isDisabled,
  isLoading,
  onClick,
}: {
  field: 'title' | 'caption';
  value?: string;
  isDisabled: boolean;
  isLoading: boolean;
  onClick: () => void;
}) {
  const translate = useTranslations('ui.postBatch.setup');
  const hasText = Boolean(value?.trim());
  const label =
    field === 'title'
      ? translate(hasText ? 'enhanceTitle' : 'generateTitle')
      : translate(hasText ? 'enhanceCaption' : 'generateCaption');
  return (
    <Button
      type="button"
      ariaLabel={label}
      tooltip={label}
      icon={<Sparkles aria-hidden="true" className="size-3.5" />}
      isDisabled={isDisabled || isLoading}
      isLoading={isLoading}
      onClick={onClick}
      size={ButtonSize.ICON}
      variant={ButtonVariant.DEFAULT}
      withWrapper={false}
      className={
        field === 'title'
          ? 'size-7 shrink-0'
          : 'absolute right-1.5 bottom-1.5 size-7 shrink-0'
      }
    />
  );
}
