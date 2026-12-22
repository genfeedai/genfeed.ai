'use client';

import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { OrganizationsService } from '@genfeedai/services/organization/organizations.service';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@ui/primitives/dialog';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import type { CreateOrganizationDialogsProps } from '@/props/ui/scope-switcher.props';

// Loaded on first "New organization": its zod form validation and form
// primitives stay out of the first-load JavaScript of every protected route.
const LazyCreateOrganizationDialog = dynamic(
  () => import('./CreateOrganizationDialog'),
  { ssr: false },
);

/** The New organization dialog, or why this account cannot have one. */
export default function CreateOrganizationDialogs({
  isMounted,
  isOpen,
  isRefused,
  onOpenChange,
}: CreateOrganizationDialogsProps) {
  const translate = useTranslations('ui.scopeSwitcher');
  const getOrgsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  if (isRefused) {
    return (
      <Dialog onOpenChange={onOpenChange} open>
        <DialogContent aria-describedby={undefined} size="sm">
          <DialogBody>
            <DialogTitle>{translate('createUnavailable')}</DialogTitle>
          </DialogBody>
        </DialogContent>
      </Dialog>
    );
  }

  return isMounted ? (
    <LazyCreateOrganizationDialog
      getOrgsService={getOrgsService}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
    />
  ) : null;
}
