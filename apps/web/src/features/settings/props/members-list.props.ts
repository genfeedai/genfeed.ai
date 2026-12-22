import type { IBrand, IMember, IRole } from '@genfeedai/contracts/interfaces';
import type {
  MembersService,
  SeatRetention,
} from '@services/organization/members.service';

export type MemberBrandAccessProps = {
  member: IMember;
  viewerRole: string | null | undefined;
  onAssignBrands: (member: IMember) => void;
};

export interface MemberDetailsProps {
  member: IMember;
  organizationId: string;
  actorRole: string | null | undefined;
  brands: IBrand[];
  roles: IRole[];
  isLoadingRoles: boolean;
  rolesError: string | null;
  onLoadRoles: () => void;
  onUpdated: (member: IMember) => void;
  onAssignBrands: (member: IMember) => void;
}

export type SeatRetentionPanelProps = {
  organizationId: string;
  getService: () => Promise<MembersService>;
};
export type SeatRetentionChoiceProps = {
  plan: SeatRetention;
  getService: SeatRetentionPanelProps['getService'];
  reload: () => Promise<unknown>;
};
