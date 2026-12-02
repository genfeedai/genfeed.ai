'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import ModalActions from '@ui/modals/actions/ModalActions';
import { Button } from '@ui/primitives/button';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';

type Props = {
  generatedImageId: string | null;
  generatedImageUrl: string | null;
  isGenerating: boolean;
  onTryAgain: () => void;
  onConfirmImage: () => void;
  onClose: () => void;
};

export default function IllustrationActions({
  generatedImageId,
  generatedImageUrl,
  isGenerating,
  onTryAgain,
  onConfirmImage,
  onClose,
}: Props) {
  const translate = useTranslations('ui.modalIllustration');

  const { href } = useOrgUrl();
  const isAgentAvailable = useIsAppAvailable('agent');

  return (
    <ModalActions>
      {/* One-off generation is Agent-first — Studio has no image prompt bar. */}
      {isAgentAvailable ? (
        <Button variant={ButtonVariant.SECONDARY} asChild>
          <Link href={href(APP_ROUTES.AGENT.NEW)}>
            <ExternalLink className="size-4" />

            {translate('agent')}
          </Link>
        </Button>
      ) : null}

      <div className="flex-1" />

      {generatedImageId && !isGenerating ? (
        <>
          <Button
            label={translate('tryAgain')}
            variant={ButtonVariant.SECONDARY}
            onClick={onTryAgain}
            isDisabled={!generatedImageUrl}
            isLoading={isGenerating}
          />

          <Button
            label={
              generatedImageUrl ? 'Use This Image' : 'Use Image (Processing)'
            }
            variant={ButtonVariant.DEFAULT}
            onClick={onConfirmImage}
            isDisabled={!generatedImageUrl}
            isLoading={isGenerating}
          />
        </>
      ) : (
        <Button
          label={translate('cancel')}
          variant={ButtonVariant.SECONDARY}
          onClick={onClose}
          isDisabled={isGenerating}
        />
      )}
    </ModalActions>
  );
}
