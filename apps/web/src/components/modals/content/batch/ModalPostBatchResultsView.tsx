'use client';

import { ButtonVariant, PostStatus } from '@genfeedai/contracts';
import type { PlatformSubmissionStatus } from '@genfeedai/contracts/interfaces/modals/platform-submission-status.interface';
import { getPublishingPostsHref } from '@genfeedai/helpers/content/posts.helper';
import { getSubmissionPlatformState } from '@genfeedai/helpers/ui/platform-status/platform-status.helper';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import PlatformStatus from '@ui/display/platform-status/PlatformStatus';
import ModalActions from '@ui/modals/actions/ModalActions';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

type ModalPostBatchResultsViewProps = {
  platformStatuses: PlatformSubmissionStatus[];
  onClose: () => void;
};

export default function ModalPostBatchResultsView({
  platformStatuses,
  onClose,
}: ModalPostBatchResultsViewProps) {
  const { push } = useRouter();
  const translate = useTranslations('ui.postBatch.results');
  const completedCount = platformStatuses.filter(
    (status) => status.status === 'completed',
  ).length;
  const isInProgress = platformStatuses.some(
    (status) => status.status === 'pending' || status.status === 'submitting',
  );
  const isFinished =
    platformStatuses.length > 0 &&
    platformStatuses.every(
      (status) => status.status === 'completed' || status.status === 'failed',
    );

  return (
    <div className="h-full flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <h2 className="text-2xl font-semibold mb-2">{translate('title')}</h2>

          <p className="text-foreground/70">
            {translate(isInProgress ? 'summaryPending' : 'summaryDone', {
              completed: completedCount,
              total: platformStatuses.length,
            })}
          </p>
        </div>

        <ul className="divide-y divide-border">
          {platformStatuses.map((status) => (
            <li className="space-y-1 py-3" key={status.credentialId}>
              <div className="flex items-center justify-between gap-3">
                <PlatformStatus
                  platform={status.platform}
                  state={getSubmissionPlatformState(status.status)}
                />
                {status.handle ? (
                  <span className="text-xs text-muted-foreground">
                    @{status.handle}
                  </span>
                ) : null}
              </div>
              {status.error ? (
                <p className="text-sm text-destructive">{status.error}</p>
              ) : null}
            </li>
          ))}
        </ul>

        {/* Final confirmation - only show when all submissions complete */}
        {isFinished ? (
          <div className="w-full space-y-4 pt-4 border-t border-border">
            <Alert variant="success" className="w-full">
              <div className="space-y-1">
                <p className="font-semibold">{translate('allCreated')}</p>
                <p className="text-sm opacity-80">
                  {translate('waiting', { count: completedCount })}
                </p>
              </div>
            </Alert>

            <ModalActions className="w-full justify-between">
              <Button
                label={translate('close')}
                variant={ButtonVariant.GHOST}
                onClick={onClose}
              />

              <Button
                label={translate('viewScheduled')}
                variant={ButtonVariant.DEFAULT}
                onClick={() => {
                  push(
                    `${EnvironmentService.apps.app}${getPublishingPostsHref({
                      status: PostStatus.SCHEDULED,
                    })}`,
                  );
                }}
              />
            </ModalActions>
          </div>
        ) : null}
      </div>
    </div>
  );
}
