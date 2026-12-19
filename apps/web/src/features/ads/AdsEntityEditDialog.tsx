'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonVariant } from '@genfeedai/contracts';
import { toDateTimeLocalInput } from '@helpers/formatting/timezone/timezone.helper';
import {
  getJsonApiErrorMember,
  getJsonApiErrorMessage,
} from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';

import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import {
  canEditEndDate,
  formatAdMoney,
  getEditableBudget,
  getReviewedValues,
  rebaseEntityDraft,
  reviewEntityDraft,
  toEntityDraft,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsEntityDraft,
  AdsEntityEditDialogProps,
} from '@/features/ads/props/ads-manager.props';

const FORM_ID = 'ads-entity-edit-form';
const NAME_MAX_LENGTH = 255;

/** Name, budget and end date of one item, confirmed before they are sent. */
export default function AdsEntityEditDialog({
  account,
  level,
  onClose,
  onSave,
  row: currentRow,
}: AdsEntityEditDialogProps) {
  const translate = useTranslations('pages.adsManager.edit');
  const locale = useLocale();
  const { openConfirm } = useConfirmModal();
  // As opened: a background refresh must not turn an untouched field into a
  // change back to its old value.
  const [row, setRow] = useState(currentRow);
  const [hasConflict, setHasConflict] = useState(false);
  const [draft, setDraft] = useState(() =>
    toEntityDraft(row, account.timezone),
  );
  const [saveError, setSaveError] = useState<string>();
  // After a refused save the form follows the refreshed item, so the next
  // review starts from the values that are live now.
  if (hasConflict && row !== currentRow) {
    setDraft(rebaseEntityDraft(draft, row, currentRow, account.timezone));
    setRow(currentRow);
  }
  const budget = getEditableBudget(row);
  const { changes, errors } = reviewEntityDraft(row, draft, account.timezone);
  const hasErrors = Object.keys(errors).length > 0;
  const hasChanges = Object.keys(changes).length > 0;

  function setField(field: keyof AdsEntityDraft, value: string): void {
    setSaveError(undefined);
    setDraft((previous) => ({ ...previous, [field]: value }));
  }

  function errorFor(field: keyof AdsEntityDraft): string | undefined {
    const error = errors[field];
    return error && translate(`invalid.${error}`);
  }

  function describeChanges(): string {
    const lines: string[] = [];
    if (changes.name)
      lines.push(translate('confirm.name', { value: changes.name }));
    const amount = budget && changes[budget.field];
    if (budget && amount !== undefined)
      lines.push(
        translate(`confirm.${budget.field}`, {
          from: formatAdMoney(budget.amount, account.currency, locale),
          to: formatAdMoney(amount, account.currency, locale),
        }),
      );
    if (changes.endTime)
      lines.push(
        translate('confirm.endTime', {
          value: new Intl.DateTimeFormat(locale, {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: account.timezone,
          }).format(new Date(changes.endTime)),
        }),
      );
    return [...lines, translate('confirm.live')].join(' ');
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (hasErrors || !hasChanges) return;
    openConfirm({
      cancelLabel: translate('confirm.cancel'),
      confirmLabel: translate('confirm.save'),
      label: translate('confirm.title', { name: row.name }),
      message: describeChanges(),
      onConfirm: async () => {
        setSaveError(undefined);
        try {
          await onSave({
            ...changes,
            expected: getReviewedValues(row, changes),
          });
          NotificationsService.getInstance().success(
            translate('success', { name: changes.name ?? row.name }),
          );
          onClose();
        } catch (error) {
          logger.error('Failed to edit an ad platform item', error);
          const isConflict = getJsonApiErrorMember(error)?.status === 409;
          if (isConflict) setHasConflict(true);
          setSaveError(
            isConflict
              ? translate('conflict')
              : getJsonApiErrorMessage(error, translate('error')),
          );
        }
      },
    });
  }

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && onClose()} open>
      <DialogContent
        onCloseAutoFocus={(event) => event.preventDefault()}
        size="sm"
      >
        <DialogHeader>
          <DialogTitle>{translate('title', { name: row.name })}</DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Form id={FORM_ID} noValidate onSubmit={submit}>
            <Field
              error={errorFor('name')}
              htmlFor="ads-entity-name"
              isRequired
              label={translate('name')}
            >
              <Input
                id="ads-entity-name"
                maxLength={NAME_MAX_LENGTH}
                onChange={(event) => setField('name', event.target.value)}
                type="text"
                value={draft.name}
              />
            </Field>
            {budget ? (
              <Field
                error={errorFor('budget')}
                htmlFor="ads-entity-budget"
                isRequired
                label={translate(budget.field, { currency: account.currency })}
              >
                <Input
                  id="ads-entity-budget"
                  min={0}
                  onChange={(event) => setField('budget', event.target.value)}
                  step="any"
                  type="number"
                  value={draft.budget}
                />
              </Field>
            ) : null}
            {canEditEndDate(level, account.timezone, account.platform) ? (
              <Field
                error={errorFor('endTime')}
                helpText={translate('timezone', { timezone: account.timezone })}
                htmlFor="ads-entity-end"
                label={translate('endTime')}
              >
                <Input
                  id="ads-entity-end"
                  min={toDateTimeLocalInput(new Date(), account.timezone)}
                  onChange={(event) => setField('endTime', event.target.value)}
                  type="datetime-local"
                  value={draft.endTime}
                />
              </Field>
            ) : null}
            {saveError ? (
              <Alert variant="destructive">{saveError}</Alert>
            ) : null}
          </Form>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant={ButtonVariant.SECONDARY} withWrapper={false}>
              {translate('cancel')}
            </Button>
          </DialogClose>
          <Button
            form={FORM_ID}
            isDisabled={hasErrors || !hasChanges}
            type="submit"
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            {translate('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
