import {
  formatPlatformLabel,
  isOrganicPostingPlatform,
  parsePlatform,
} from '@genfeedai/contracts';
import type {
  IBrand,
  ICredential,
  IPost,
  ITurboRunItem,
} from '@genfeedai/contracts/interfaces';
import { formatAccountHandle } from '@helpers/publisher/connected-account.helper';
import type {
  ReviewDraftChoice,
  ReviewDraftPiece,
  ReviewDraftPlan,
} from '@/props/publishing/review-queue.props';
import { isReadingFormat } from './review-piece.helpers';
import { isPastDate } from './review-schedule.helpers';

/** A post for a social account. Articles, ads and engagement are not. */
function isTargetedDraft(item: ITurboRunItem): boolean {
  return (
    Boolean(item.postId) &&
    !item.isAdDraft &&
    !isReadingFormat(item.format) &&
    item.type !== 'engagement'
  );
}

/** The accounts a post of this brand can go to. */
export function getReviewAccounts(
  brand: Pick<IBrand, 'credentials'> | undefined,
): ICredential[] {
  return (brand?.credentials ?? []).filter(
    (credential) =>
      credential.isConnected &&
      !credential.needsAccountSelection &&
      isOrganicPostingPlatform(credential.platform),
  );
}

/**
 * Where a draft goes and when: what the reviewer picked, else what the post
 * already says. A network with one account needs no pick. Null for a piece that
 * is not posted to an account.
 */
export function resolveDraftPlan({
  accounts,
  choice,
  piece: { item },
  post,
}: {
  accounts: readonly ICredential[];
  choice?: ReviewDraftChoice;
  piece: Pick<ReviewDraftPiece, 'item'>;
  /** The post as it stands now, once it has loaded. */
  post?: IPost | null;
}): ReviewDraftPlan | null {
  if (!isTargetedDraft(item)) return null;
  const network =
    parsePlatform(post?.platform ?? item.postPlatform ?? item.platform) ?? null;
  const isOnNetwork = (account: ICredential) =>
    parsePlatform(account.platform) === network;
  const onNetwork = accounts.filter(isOnNetwork);
  const savedId = post ? post.credentialId : item.postCredentialId;
  const saved = accounts.filter((account) => account.id === savedId);
  const chosenIds = choice?.credentialIds;
  const savedDate = post ? post.scheduledDate : item.postScheduledDate;
  const scheduledDate =
    choice?.scheduledDate ?? savedDate ?? item.scheduledDate ?? undefined;
  const picked = chosenIds
    ? accounts.filter((account) => chosenIds.includes(account.id))
    : saved.length > 0
      ? saved
      : onNetwork.length === 1
        ? onNetwork
        : [];
  return {
    accounts: [
      ...onNetwork,
      ...accounts.filter((account) => !isOnNetwork(account)),
    ],
    isSaved:
      picked.length === 1 &&
      picked[0]?.id === savedId &&
      scheduledDate === savedDate,
    network,
    picked,
    scheduledDate,
  };
}

/** Whether approving can put the draft on the calendar as it stands. */
export function isPlanComplete(plan: ReviewDraftPlan): boolean {
  return (
    plan.picked.length > 0 &&
    plan.scheduledDate !== undefined &&
    !isPastDate(plan.scheduledDate)
  );
}

/** "X, LinkedIn"; the handle too where one network has several accounts. */
export function formatPickedAccounts(accounts: readonly ICredential[]): string {
  return accounts
    .map((account) => {
      const network = formatPlatformLabel(account.platform) ?? account.platform;
      const handle = formatAccountHandle(account.externalHandle);
      const isShared =
        accounts.filter(({ platform }) => platform === account.platform)
          .length > 1;
      return isShared && handle ? `${network} ${handle}` : network;
    })
    .join(', ');
}
