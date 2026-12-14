import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  IBrand,
  INotificationInboxCount,
  INotificationInboxItem,
  INotificationInboxPage,
  INotificationPreference,
  IOrganization,
  IQueryParams,
  ISetting,
  ISignupAttribution,
  IUser,
  IUserSignupNetwork,
  NotificationChannel,
  NotificationTopic,
  ProductEmailTopic,
} from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { Setting } from '@genfeedai/models/analytics/setting.model';
import { User } from '@genfeedai/models/auth/user.model';
import { Brand } from '@genfeedai/models/organization/brand.model';
import { Organization } from '@genfeedai/models/organization/organization.model';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';
import { normalizeOperationError } from '@services/core/operation-error';
import { serializeRequest } from '@services/core/request-serializers';
import type { AxiosRequestConfig } from 'axios';

/** What "Mark churned" did to the user's paid subscriptions. */
export interface IUserChurnOutcome {
  churn: {
    /** Subscriptions set to end at the close of the paid period. */
    cancelledSubscriptions: number;
    /** Stripe ids Stripe refused to cancel; these still bill. */
    failedSubscriptions: string[];
  };
  user: IUser;
}

function parseChurnMeta(
  meta: Record<string, unknown> | undefined,
): IUserChurnOutcome['churn'] {
  const churn = (meta?.churn ?? {}) as {
    cancelledSubscriptions?: unknown;
    failedSubscriptions?: unknown;
  };
  return {
    cancelledSubscriptions:
      typeof churn.cancelledSubscriptions === 'number'
        ? churn.cancelledSubscriptions
        : 0,
    failedSubscriptions: Array.isArray(churn.failedSubscriptions)
      ? churn.failedSubscriptions.filter(
          (id): id is string => typeof id === 'string',
        )
      : [],
  };
}

export class UsersService extends BaseService<User> {
  constructor(token: string) {
    super(API_ENDPOINTS.USERS, token, User);
  }

  public static getInstance(token: string): UsersService {
    return BaseService.getDataServiceInstance(UsersService, token);
  }

  public async findSignupNetwork(
    userId: string,
    signal: AbortSignal,
  ): Promise<IUserSignupNetwork> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `${encodeURIComponent(userId)}/signup-network`,
      { signal },
    );
    return this.extractResource<IUserSignupNetwork>(response.data);
  }

  private async findMeBrandsPage(
    params: IQueryParams,
  ): Promise<{ items: Brand[]; totalPages: number }> {
    return await this.instance
      .get<JsonApiResponseDocument>('me/brands', { params })
      .then((res) => ({
        items: this.extractCollection<Partial<Brand>>(res.data).map(
          (b) => new Brand(b),
        ),
        totalPages: Math.max(1, res.data.links?.pagination?.pages ?? 1),
      }));
  }

  public async findMeBrands(params: IQueryParams): Promise<Brand[]> {
    return (await this.findMeBrandsPage(params)).items;
  }

  /**
   * Every brand the signed-in user can reach, across all server pages.
   *
   * `me/brands` is paginated server-side like any other list endpoint, so the
   * brand switcher has to walk the pages rather than pass the ignored
   * `pagination: false`.
   */
  public async findAllMeBrands(params: IQueryParams = {}): Promise<Brand[]> {
    return await this.collectAllPages<Brand>(params, (pageQuery) =>
      this.findMeBrandsPage(pageQuery as IQueryParams),
    );
  }

  public async findMeOrganizations(): Promise<IOrganization[]> {
    return await this.instance
      .get<JsonApiResponseDocument>('me/organizations')
      .then((res) =>
        this.extractCollection<IOrganization>(res.data).map(
          (o) => new Organization(o),
        ),
      );
  }

  /**
   * Marks `id` as the signed-in member's current brand. The server derives
   * everything it needs from the URL param and the authenticated user, so
   * this sends no body.
   */
  public async patchMeBrand(id: string): Promise<IBrand> {
    return await this.instance
      .patch<JsonApiResponseDocument>(`me/brands/${id}`, {})
      .then((res) => res.data)
      .then((res) => new Brand(this.extractResource<Partial<IBrand>>(res)));
  }

  public async patchSettings(
    id: string,
    settings: Partial<ISetting>,
  ): Promise<ISetting> {
    const data = await serializeRequest('SettingSerializer', settings);
    return await this.instance
      .patch<JsonApiResponseDocument>(`/${id}/settings`, data)
      .then((res) => res.data)
      .then((res) => new Setting(this.extractResource<Partial<ISetting>>(res)));
  }

  public async patchMeSettings(settings: Partial<ISetting>): Promise<ISetting> {
    const data = await serializeRequest('SettingSerializer', settings);
    return await this.instance
      .patch<JsonApiResponseDocument>('me/settings', data)
      .then((res) => res.data)
      .then((res) => new Setting(this.extractResource<Partial<ISetting>>(res)));
  }

  /**
   * The signed-in user's settings. `favoriteWorkflowIds` holds only live
   * workflows of the active organization.
   */
  public async findMeSettings(signal?: AbortSignal): Promise<ISetting> {
    return await this.instance
      .get<JsonApiResponseDocument>('me/settings', { signal })
      .then((res) => res.data)
      .then((res) => new Setting(this.extractResource<Partial<ISetting>>(res)));
  }

  /**
   * Replaces the signed-in user's favorite workflows. The API rejects the
   * whole list (400) unless every id is a live workflow of the active
   * organization, and caps it at 50 entries.
   */
  public async patchMeFavoriteWorkflowIds(
    favoriteWorkflowIds: string[],
  ): Promise<ISetting> {
    return await this.patchMeSettings({ favoriteWorkflowIds });
  }

  public async findNotificationInbox(
    organizationId: string,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<INotificationInboxPage> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      'me/notification-inbox',
      { params: { organizationId, cursor }, signal },
    );
    return {
      items: this.extractCollection<INotificationInboxItem>(response.data),
      nextCursor: response.data.links?.cursor?.nextCursor ?? null,
    };
  }

  public async notificationInboxCount(
    organizationId: string,
    signal?: AbortSignal,
  ): Promise<INotificationInboxCount> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      'me/notification-inbox/unread-count',
      { params: { organizationId }, signal },
    );
    return this.extractResource<INotificationInboxCount>(response.data);
  }

  public async readNotificationInbox(
    organizationId: string,
    ids: string[] | null,
  ): Promise<INotificationInboxCount> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `me/notification-inbox/${ids ? 'read' : 'read-all'}`,
      ids ?? [],
      { params: { organizationId } },
    );
    return this.extractResource<INotificationInboxCount>(response.data);
  }

  public async findWorkflowEmailNotificationPreference(
    signal?: AbortSignal,
  ): Promise<INotificationPreference> {
    return await this.instance
      .get<JsonApiResponseDocument>(
        'me/notification-preferences/workflow-status/email',
        { signal },
      )
      .then((res) => this.extractResource<INotificationPreference>(res.data));
  }

  public async patchWorkflowEmailNotificationPreference(
    isEnabled: boolean,
  ): Promise<INotificationPreference> {
    const data = await serializeRequest('NotificationPreferenceSerializer', {
      isEnabled,
    });
    return await this.instance
      .patch<JsonApiResponseDocument>(
        'me/notification-preferences/workflow-status/email',
        data,
      )
      .then((res) => this.extractResource<INotificationPreference>(res.data));
  }

  public async findAgentEmailNotificationPreference(
    signal?: AbortSignal,
  ): Promise<INotificationPreference> {
    return await this.instance
      .get<JsonApiResponseDocument>(
        'me/notification-preferences/agent-status/email',
        { signal },
      )
      .then((res) => this.extractResource<INotificationPreference>(res.data));
  }

  public async patchAgentEmailNotificationPreference(
    isEnabled: boolean,
  ): Promise<INotificationPreference> {
    const data = await serializeRequest('NotificationPreferenceSerializer', {
      isEnabled,
    });
    return await this.instance
      .patch<JsonApiResponseDocument>(
        'me/notification-preferences/agent-status/email',
        data,
      )
      .then((res) => this.extractResource<INotificationPreference>(res.data));
  }

  public async findProductEmailPreference(
    topic: ProductEmailTopic,
    signal?: AbortSignal,
  ): Promise<INotificationPreference> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `me/notification-preferences/product/${topic}/email`,
      { signal },
    );
    return this.extractResource<INotificationPreference>(response.data);
  }

  public async patchProductEmailPreference(
    topic: ProductEmailTopic,
    isEnabled: boolean,
  ): Promise<INotificationPreference> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `me/notification-preferences/product/${topic}/email`,
      await serializeRequest('NotificationPreferenceSerializer', { isEnabled }),
    );
    return this.extractResource<INotificationPreference>(response.data);
  }

  public async findTopicChannelNotificationPreferences(
    signal?: AbortSignal,
  ): Promise<INotificationPreference[]> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      'me/notification-preferences/topics',
      { signal },
    );
    return this.extractCollection<INotificationPreference>(response.data);
  }

  public async patchTopicChannelNotificationPreference(
    topic: NotificationTopic,
    channel: NotificationChannel,
    isEnabled: boolean,
  ): Promise<INotificationPreference> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `me/notification-preferences/topics/${topic}/${channel}`,
      await serializeRequest('NotificationPreferenceSerializer', { isEnabled }),
    );
    return this.extractResource<INotificationPreference>(response.data);
  }

  public async findMe(): Promise<IUser> {
    return await this.instance
      .get<JsonApiResponseDocument>('me')
      .then((res) => this.mapOne(res.data));
  }

  public async updateAdminProfile(
    userId: string,
    profile: Pick<IUser, 'firstName' | 'lastName' | 'handle'>,
  ): Promise<IUser> {
    const options: AxiosRequestConfig & IHttpRequestOptions = {
      handledErrorStatuses: [400, 409, 422, 500, 502, 503, 504],
    };
    try {
      const response = await this.instance.patch<JsonApiResponseDocument>(
        `/${userId}/profile`,
        profile,
        options,
      );
      return this.mapOne(response.data);
    } catch (error) {
      throw normalizeOperationError('updateAdminProfile', error);
    }
  }

  public async resetOnboarding(userId: string): Promise<IUser> {
    const options: AxiosRequestConfig & IHttpRequestOptions = {
      handledErrorStatuses: [400, 409, 422, 500, 502, 503, 504],
    };
    try {
      const response = await this.instance.post<JsonApiResponseDocument>(
        `/${userId}/onboarding/reset`,
        undefined,
        options,
      );
      return this.mapOne(response.data);
    } catch (error) {
      throw normalizeOperationError('resetOnboarding', error);
    }
  }

  /** Bans a user for `days` days, or for good when `days` is omitted. */
  public async banUser(
    userId: string,
    reason: string,
    days?: number,
  ): Promise<IUser> {
    return (
      await this.postStandingAction(
        userId,
        'ban',
        days ? { days, reason } : { reason },
      )
    ).user;
  }

  public async unbanUser(userId: string): Promise<IUser> {
    return (await this.postStandingAction(userId, 'unban')).user;
  }

  /**
   * Unsubscribes the user from email and ends any subscription at period end.
   * `churn` says how many subscriptions were set to end and the Stripe ids of
   * those Stripe refused to cancel, which still bill.
   */
  public async markChurned(userId: string): Promise<IUserChurnOutcome> {
    const { user, meta } = await this.postStandingAction(userId, 'churn');
    return { churn: parseChurnMeta(meta), user };
  }

  public async reopenUser(userId: string): Promise<IUser> {
    return (await this.postStandingAction(userId, 'reopen')).user;
  }

  private async postStandingAction(
    userId: string,
    action: 'ban' | 'unban' | 'churn' | 'reopen',
    body?: Record<string, unknown>,
  ): Promise<{ user: IUser; meta?: Record<string, unknown> }> {
    const options: AxiosRequestConfig & IHttpRequestOptions = {
      handledErrorStatuses: [400, 404, 409, 422, 500, 502, 503, 504],
    };
    try {
      const response = await this.instance.post<JsonApiResponseDocument>(
        `/${userId}/${action}`,
        body,
        options,
      );
      return {
        meta: response.data.meta,
        user: await this.mapOne(response.data),
      };
    } catch (error) {
      throw normalizeOperationError(`${action}User`, error);
    }
  }

  /**
   * Marks a user's onboarding completed without the user walking the wizard.
   * A superadmin may do it for anyone and a user for themself (the onboarding
   * wizard calls the same route). Only the completion flags change; credits and
   * funnel events are not granted or captured.
   */
  public async completeOnboarding(userId: string): Promise<IUser> {
    const options: AxiosRequestConfig & IHttpRequestOptions = {
      handledErrorStatuses: [400, 404, 409, 422, 500, 502, 503, 504],
    };
    try {
      const response = await this.instance.patch<JsonApiResponseDocument>(
        `/${userId}/onboarding`,
        { isOnboardingCompleted: true },
        options,
      );
      return this.mapOne(response.data);
    } catch (error) {
      throw normalizeOperationError('completeOnboarding', error);
    }
  }

  public async patchMe(body: Partial<IUser>): Promise<IUser> {
    return await this.instance
      .patch<JsonApiResponseDocument>('me', body)
      .then((res) => this.mapOne(res.data));
  }

  /**
   * First-asset unlock gate — persist the per-user "explore anyway" escape hatch.
   * The API also invalidates the access-bootstrap cache so the next bootstrap
   * reflects the dismissal.
   */
  public async dismissAssetGate(): Promise<IUser> {
    return await this.instance
      .patch<JsonApiResponseDocument>('me/asset-gate', {
        hasDismissedAssetGate: true,
      })
      .then((res) => this.mapOne(res.data));
  }

  /** Record the first-touch acquisition source; the API keeps the first one. */
  public async recordSignupAttribution(
    attribution: ISignupAttribution,
  ): Promise<void> {
    await this.instance.post('me/signup-attribution', attribution);
  }
}
