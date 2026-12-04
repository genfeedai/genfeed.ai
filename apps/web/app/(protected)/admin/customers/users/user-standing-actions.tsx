'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { IUser } from '@genfeedai/contracts/interfaces';
import {
  closeModal,
  openModal,
} from '@genfeedai/helpers/ui/modal/modal.helper';
import type { UserStandingActionsProps } from '@genfeedai/props/admin/user-standing-actions.props';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  type IUserChurnOutcome,
  UsersService,
} from '@services/organization/users.service';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Textarea } from '@ui/primitives/textarea';
import { getApiErrorMessage } from '@utils/error/error-handler.util';
import { Ban, MailX, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { getUserStanding } from './user-standing.helpers';

const CHURN_MODAL_ID = 'admin-user-churn';
const BAN_MODAL_ID = 'admin-user-ban';

type BanLength = 'permanent' | '30' | '7';

/**
 * Operator actions for a user who left or who abuses the platform: mark them
 * churned (unsubscribe, end billing at period end) or ban them (signed out,
 * keys revoked). Both are reversible and keep the account and its data.
 */
export default function UserStandingActions({
  user,
  onUpdated,
}: UserStandingActionsProps) {
  const translate = useTranslations('pages.adminUsers.standing');
  const standing = getUserStanding(user);
  const [error, setError] = useState<string | null>(null);
  const [churn, setChurn] = useState<IUserChurnOutcome['churn'] | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [banLength, setBanLength] = useState<BanLength>('permanent');
  const getService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );

  async function run(
    action: (service: UsersService) => Promise<IUser>,
    modalId?: string,
  ) {
    setIsWorking(true);
    setError(null);
    setChurn(null);
    try {
      const service = await getService();
      const updated = await action(service);
      onUpdated?.(updated);
      if (modalId) {
        closeModal(modalId);
      }
    } catch (caught) {
      setError(getApiErrorMessage(caught, translate('failed')));
    } finally {
      setIsWorking(false);
    }
  }

  async function markChurned() {
    let outcome: IUserChurnOutcome['churn'] | null = null;
    await run(async (service) => {
      const result = await service.markChurned(user.id);
      outcome = result.churn;
      return result.user;
    }, CHURN_MODAL_ID);
    setChurn(outcome);
  }

  const trimmedReason = banReason.trim();

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {standing === 'active' ? (
          <Button
            icon={<MailX />}
            label={translate('markChurned')}
            onClick={() => {
              setError(null);
              openModal(CHURN_MODAL_ID);
            }}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
        {standing === 'churned' ? (
          <Button
            icon={<Undo2 />}
            isDisabled={isWorking}
            label={translate('reopen')}
            onClick={() => {
              void run((service) => service.reopenUser(user.id));
            }}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
        {standing === 'banned' ? (
          <Button
            icon={<Undo2 />}
            isDisabled={isWorking}
            label={translate('unban')}
            onClick={() => {
              void run((service) => service.unbanUser(user.id));
            }}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
        {standing !== 'banned' ? (
          <Button
            icon={<Ban />}
            label={translate('ban')}
            onClick={() => {
              setError(null);
              setBanReason('');
              setBanLength('permanent');
              openModal(BAN_MODAL_ID);
            }}
            variant={ButtonVariant.DESTRUCTIVE}
          />
        ) : null}
      </div>
      {churn ? (
        <p
          className={
            churn.failedSubscriptions.length > 0
              ? 'text-sm text-destructive'
              : 'text-sm text-muted-foreground'
          }
          role={churn.failedSubscriptions.length > 0 ? 'alert' : 'status'}
        >
          {churn.failedSubscriptions.length > 0
            ? translate('churnStillBilling', {
                count: churn.failedSubscriptions.length,
                ids: churn.failedSubscriptions.join(', '),
              })
            : churn.cancelledSubscriptions > 0
              ? translate('churnEnded', { count: churn.cancelledSubscriptions })
              : translate('churnDone')}
        </p>
      ) : null}
      {error && standing !== 'active' ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <Modal
        error={error ?? undefined}
        id={CHURN_MODAL_ID}
        isError
        size="md"
        title={translate('churnTitle')}
      >
        <p className="text-sm text-muted-foreground">
          {translate('churnBody')}
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{translate('churnEmail')}</li>
          <li>{translate('churnBilling')}</li>
          <li>{translate('churnBadge')}</li>
        </ul>
        <ModalActions>
          <Button
            label={translate('cancel')}
            onClick={() => closeModal(CHURN_MODAL_ID)}
            variant={ButtonVariant.SECONDARY}
          />
          <Button
            isDisabled={isWorking}
            label={translate('markChurned')}
            onClick={() => {
              void markChurned();
            }}
          />
        </ModalActions>
      </Modal>

      <Modal
        error={error ?? undefined}
        id={BAN_MODAL_ID}
        isError
        size="md"
        title={translate('banTitle')}
      >
        <p className="text-sm text-muted-foreground">{translate('banBody')}</p>
        <Field
          helpText={translate('banReasonHelp')}
          isRequired
          label={translate('banReason')}
        >
          <Textarea
            onChange={(event) => setBanReason(event.target.value)}
            placeholder={translate('banReasonPlaceholder')}
            value={banReason}
          />
        </Field>
        <Field label={translate('banLength')}>
          <SegmentedControl<BanLength>
            ariaLabel={translate('banLength')}
            onValueChange={setBanLength}
            options={[
              { label: translate('banPermanent'), value: 'permanent' },
              { label: translate('ban30Days'), value: '30' },
              { label: translate('ban7Days'), value: '7' },
            ]}
            size="sm"
            value={banLength}
          />
        </Field>
        <ModalActions>
          <Button
            label={translate('cancel')}
            onClick={() => closeModal(BAN_MODAL_ID)}
            variant={ButtonVariant.SECONDARY}
          />
          <Button
            isDisabled={isWorking || trimmedReason === ''}
            label={translate('ban')}
            onClick={() => {
              void run(
                (service) =>
                  service.banUser(
                    user.id,
                    trimmedReason,
                    banLength === 'permanent' ? undefined : Number(banLength),
                  ),
                BAN_MODAL_ID,
              );
            }}
            variant={ButtonVariant.DESTRUCTIVE}
          />
        </ModalActions>
      </Modal>
    </>
  );
}
