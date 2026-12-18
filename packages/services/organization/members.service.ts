import {
  API_ENDPOINTS,
  type NativeSecondaryAppId,
  normalizeInstalledAppIds,
} from '@genfeedai/contracts/constants';
import type {
  IMemberInvitation,
  MemberAppsResponse,
} from '@genfeedai/contracts/interfaces';
import { Member } from '@genfeedai/models/organization/member.model';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';

export interface SeatRetention {
  effectiveAt: string;
  limit: number;
  memberIds: string[];
  members: {
    id: string;
    role: { key: string };
    user: { name: string | null; handle: string };
  }[];
}
export class MembersService extends BaseService<Member> {
  constructor(token: string) {
    super(API_ENDPOINTS.MEMBERS, token, Member);
  }

  public static getInstance(token: string): MembersService {
    return BaseService.getDataServiceInstance(MembersService, token);
  }

  async getSeatRetention() {
    return (
      (await this.instance.get<SeatRetention | null>('/me/seat-retention'))
        .data || null
    );
  }

  async saveSeatRetention(
    choice: Pick<SeatRetention, 'effectiveAt' | 'memberIds'>,
  ) {
    return (
      (
        await this.instance.put<SeatRetention | null>(
          '/me/seat-retention',
          choice,
        )
      ).data || null
    );
  }

  public async listInvitations(
    status?: IMemberInvitation['status'],
  ): Promise<IMemberInvitation[]> {
    // The API pages invitations; the settings table shows them all.
    return this.collectAllPages<IMemberInvitation>({}, async (pageQuery) => {
      const response = await this.instance.get<JsonApiResponseDocument>(
        '/invitations',
        { params: { ...pageQuery, ...(status ? { status } : {}) } },
      );
      return {
        items: this.extractCollection<IMemberInvitation>(response.data),
        totalPages: response.data.links?.pagination?.pages ?? 1,
      };
    });
  }

  public async resendInvitation(
    invitationId: string,
  ): Promise<IMemberInvitation> {
    return this.instance
      .post<JsonApiResponseDocument>(`/invitations/${invitationId}/resend`)
      .then((response) =>
        this.extractResource<IMemberInvitation>(response.data),
      );
  }

  public async revokeInvitation(
    invitationId: string,
  ): Promise<IMemberInvitation> {
    return this.instance
      .delete<JsonApiResponseDocument>(`/invitations/${invitationId}`)
      .then((response) =>
        this.extractResource<IMemberInvitation>(response.data),
      );
  }

  /** #5502 the caller's installed native apps in the session organization. */
  public async findMyApps(
    signal?: AbortSignal,
  ): Promise<NativeSecondaryAppId[]> {
    return this.instance
      .get<MemberAppsResponse>('/me/apps', { signal })
      .then((response) =>
        normalizeInstalledAppIds(response.data.installedAppIds),
      );
  }

  public async installApp(
    appId: NativeSecondaryAppId,
  ): Promise<NativeSecondaryAppId[]> {
    return this.instance
      .put<MemberAppsResponse>(`/me/apps/${appId}`)
      .then((response) =>
        normalizeInstalledAppIds(response.data.installedAppIds),
      );
  }

  public async uninstallApp(
    appId: NativeSecondaryAppId,
  ): Promise<NativeSecondaryAppId[]> {
    return this.instance
      .delete<MemberAppsResponse>(`/me/apps/${appId}`)
      .then((response) =>
        normalizeInstalledAppIds(response.data.installedAppIds),
      );
  }
}
