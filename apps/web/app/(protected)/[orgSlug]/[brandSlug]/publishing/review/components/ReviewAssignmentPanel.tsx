import type { ITurboRunItemAssignee } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { Member } from '@models/organization/member.model';
import { logger } from '@services/core/logger.service';
import { MembersService } from '@services/organization/members.service';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import type {
  ReviewAssignmentMemberOption,
  ReviewAssignmentPanelProps,
} from '@/features/posts/props/review-assignment-panel.props';

function getMemberOptionLabel(member: Member): string {
  const handle = member.user?.handle?.trim() ?? '';
  // Emails stay out of this list: a nameless teammate reads by handle.
  const name =
    member.userFullName === member.userEmail ? '' : (member.userFullName ?? '');

  if (name && handle) {
    return `${name} (@${handle})`;
  }

  return name || handle || member.userId;
}

function toMemberOption(member: Member): ReviewAssignmentMemberOption | null {
  if (!member.isActive || member.isDeleted || !member.userId) {
    return null;
  }

  return {
    id: member.userId,
    label: getMemberOptionLabel(member),
  };
}

const NO_MEMBERS: ReviewAssignmentMemberOption[] = [];

function formatAssignee(assignee: ITurboRunItemAssignee): string {
  if (assignee.displayName && assignee.handle) {
    return `${assignee.displayName} (@${assignee.handle})`;
  }

  return assignee.displayName || assignee.handle || assignee.id;
}

/** Who should decide. Picking a teammate saves at once. */
export default function ReviewAssignmentPanel({
  isActioning,
  item,
  onAssign,
  onUnassign,
}: ReviewAssignmentPanelProps) {
  const translate = useTranslations('pages.publishing.review');
  // The organization's members are cached (the viewer scopes them to the
  // organization), so reopening a review item lists them at once.
  const membersQuery = useAuthedQuery<
    MembersService,
    ReviewAssignmentMemberOption[]
  >({
    queryFn: async (service, signal) => {
      try {
        const rows = await service.findAllPages({}, signal);
        return rows
          .map((member) => toMemberOption(member))
          .filter((option): option is ReviewAssignmentMemberOption =>
            Boolean(option),
          );
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Load review assignees failed', error);
        }
        throw error;
      }
    },
    queryKey: ['review-assignee-options'],
    service: (token: string) => MembersService.getInstance(token),
  });
  const members = membersQuery.data ?? NO_MEMBERS;
  const { assignee, assigneeId } = item;
  const isListed = members.some((member) => member.id === assigneeId);

  return (
    <Select
      disabled={isActioning}
      onValueChange={(next) => {
        if (next === (assigneeId ?? '')) return;
        if (next === '') onUnassign(item.id);
        else onAssign(item.id, next);
      }}
      value={assigneeId ?? ''}
    >
      <SelectTrigger aria-label={translate('assignment.member')}>
        <SelectValue placeholder={translate('assignment.unassigned')} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="">{translate('assignment.unassigned')}</SelectItem>
        {assigneeId && !isListed ? (
          <SelectItem value={assigneeId}>
            {assignee
              ? formatAssignee(assignee)
              : translate('assignment.unavailable')}
          </SelectItem>
        ) : null}
        {members.map((member) => (
          <SelectItem key={member.id} value={member.id}>
            {member.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
