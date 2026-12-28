'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { CharacterUsage } from '@genfeedai/contracts/interfaces';
import { ErrorHandler } from '@genfeedai/utils/error/error-handler.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { PersonasService } from '@services/content/personas.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Skeleton } from '@ui/primitives/skeleton';
import { Merge, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CharacterDeleteDialogProps } from '@/props/characters/characters-page.props';

import { CHARACTER_DIALOG_ACTION_CLASS_NAME } from './character-dialog-action';

function createPersonasService(token: string): PersonasService {
  return PersonasService.getInstance(token);
}

/** Says what still uses the character before it goes. */
export default function CharacterDeleteDialog({
  character,
  onClose,
  onDeleted,
  onMergeInstead,
}: CharacterDeleteDialogProps) {
  const translate = useTranslations('common.settings.characters.remove');
  const getPersonasService = useAuthedService(createPersonasService);
  const [isDeleting, setIsDeleting] = useState(false);
  const { data: usage, error } = useAuthedQuery<
    PersonasService,
    CharacterUsage
  >({
    queryFn: (service, signal) => service.getUsage(character.id, signal),
    queryKey: ['character-usage', character.id],
    retry: false,
    service: createPersonasService,
    staleTime: 0,
  });

  const describe = (current: CharacterUsage): string[] => [
    ...(current.scheduledPostCount > 0
      ? [translate('scheduledPosts', { count: current.scheduledPostCount })]
      : []),
    ...(current.isAutopilotEnabled ? [translate('autopilot')] : []),
    ...(current.grantedOrganizationNames.length > 0
      ? [
          translate('organizations', {
            names: current.grantedOrganizationNames.join(', '),
          }),
        ]
      : []),
    ...(current.connectedAccountCount > 0
      ? [translate('accounts', { count: current.connectedAccountCount })]
      : []),
    ...(current.trainingCount > 0
      ? [translate('trainings', { count: current.trainingCount })]
      : []),
    ...(current.mediaCount > 0
      ? [translate('media', { count: current.mediaCount })]
      : []),
    ...(current.isUsedInOtherBrands ? [translate('otherBrands')] : []),
  ];

  const remove = async () => {
    if (isDeleting) {
      return;
    }
    setIsDeleting(true);
    try {
      const service = await getPersonasService();
      await service.delete(character.id);
      NotificationsService.getInstance().success(
        translate('success', { name: character.label }),
      );
      onDeleted();
    } catch (failure: unknown) {
      logger.error('Failed to delete character', failure);
      NotificationsService.getInstance().error(
        ErrorHandler.extractErrorDetails(failure).message,
      );
      setIsDeleting(false);
    }
  };

  const lines = usage ? describe(usage) : [];

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen && !isDeleting) {
          onClose();
        }
      }}
      open
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate('title', { name: character.label })}
          </DialogTitle>
          <DialogDescription>
            {character.handle
              ? translate('description', { handle: character.handle })
              : translate('descriptionWithoutHandle')}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-3 text-sm">
          {error ? (
            <Alert size="sm" variant="destructive">
              {translate('usageFailed')}
            </Alert>
          ) : !usage ? (
            <Skeleton className="h-20 w-full" />
          ) : lines.length > 0 ? (
            <Alert variant="warning">
              <p className="font-medium">{translate('usedBy')}</p>
              <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
                {lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Alert>
          ) : (
            <p>{translate('unused')}</p>
          )}
          <p className="text-muted-foreground">{translate('kept')}</p>
        </DialogBody>

        <DialogFooter>
          <Button
            className={CHARACTER_DIALOG_ACTION_CLASS_NAME}
            isDisabled={isDeleting}
            label={translate('cancel')}
            onClick={onClose}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
          <Button
            className={CHARACTER_DIALOG_ACTION_CLASS_NAME}
            icon={<Merge className="size-4" />}
            isDisabled={isDeleting}
            label={translate('mergeInstead')}
            onClick={onMergeInstead}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
          <Button
            className={CHARACTER_DIALOG_ACTION_CLASS_NAME}
            icon={<Trash2 className="size-4" />}
            isDisabled={!usage || isDeleting}
            isLoading={isDeleting}
            label={translate('confirm')}
            onClick={() => void remove()}
            variant={ButtonVariant.DESTRUCTIVE}
            withWrapper={false}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
