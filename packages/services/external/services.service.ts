import type {
  ApiKeyConnectPayload,
  GoogleSearchConsoleSite,
  ICredential,
  ICredentialOAuth,
  IFacebookLiveVideo,
  IFacebookPageCandidate,
  IGoogleAdsAccount,
  IGoogleBusinessLocation,
  OrganicSearchResult,
} from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import {
  Credential,
  CredentialOAuth,
} from '@genfeedai/models/auth/credential.model';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';
import type { AxiosRequestConfig } from 'axios';

// A refused key-based connect is a 400 (a 500 when the server cannot say
// why); the form explains both in place.
const API_KEY_CONNECT_REQUEST: AxiosRequestConfig & IHttpRequestOptions = {
  handledErrorStatuses: [400, 500],
};

export interface OAuthConnectReadinessResponse {
  status: 'available' | 'unavailable';
}

export interface SlackChannelOption {
  id: string;
  isPrivate: boolean;
  name: string;
}

export interface YouTubePlaylistOption {
  id: string;
  itemCount?: number;
  privacyStatus?: string;
  title: string;
}

export class ServicesService extends BaseService<CredentialOAuth | Credential> {
  constructor(platform: string, token: string) {
    // Pass platform-specific endpoint (e.g., '/services/twitter', '/services/instagram')
    super(`/services/${platform}`, token, CredentialOAuth);
  }

  // Note: getInstance pattern doesn't apply here due to platform parameter in constructor

  public async getConnectReadiness(): Promise<OAuthConnectReadinessResponse> {
    return await this.instance
      .get<OAuthConnectReadinessResponse>('connect-readiness')
      .then((res) => res.data);
  }

  public async postConnect(body: unknown): Promise<ICredentialOAuth> {
    return await this.instance
      .post<JsonApiResponseDocument>(`connect`, body)
      .then((res) => res.data)
      .then(
        (res) =>
          new CredentialOAuth(
            this.extractResource<Partial<ICredentialOAuth>>(res),
          ),
      );
  }

  /**
   * Connect a platform that authenticates with an API key (Ghost, dev.to,
   * Beehiiv): the server verifies the key and stores the credential, no
   * redirect. A refusal is a 400 whose `code` the connect form explains, so
   * the dev-only error modal stays out of its way.
   */
  public async postConnectWithApiKey(
    body: ApiKeyConnectPayload,
  ): Promise<ICredential> {
    return await this.instance
      .post<JsonApiResponseDocument>(`connect`, body, API_KEY_CONNECT_REQUEST)
      .then((res) => res.data)
      .then(
        (res) =>
          new Credential(this.extractResource<Partial<ICredential>>(res)),
      );
  }

  public async postVerify(body: unknown): Promise<ICredential> {
    return await this.instance
      .post<JsonApiResponseDocument>(`verify`, body)
      .then((res) => res.data)
      .then(
        (res) =>
          new Credential(this.extractResource<Partial<ICredential>>(res)),
      );
  }

  /** YouTube: the playlists owned by a connected channel, for the post playlist picker. */
  public async getYouTubePlaylists(
    brandId: string,
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<YouTubePlaylistOption[]> {
    return await this.instance
      .get<{ data: YouTubePlaylistOption[] }>('playlists', {
        params: { brandId, credentialId },
        signal,
      })
      .then((res) => res.data.data);
  }

  /** Slack: the channels of a connected workspace, for the post channel picker. */
  public async getSlackChannels(
    brandId: string,
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<SlackChannelOption[]> {
    return await this.instance
      .get<{ data: SlackChannelOption[] }>('channels', {
        params: { brandId, credentialId },
        signal,
      })
      .then((res) => res.data.data);
  }

  public async refreshAuthorizedSignals(
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<ICredential> {
    return await this.instance
      .post<JsonApiResponseDocument>(
        `${credentialId}/authorized-signals/refresh`,
        undefined,
        { signal },
      )
      .then((res) => res.data)
      .then(
        (res) =>
          new Credential(this.extractResource<Partial<ICredential>>(res)),
      );
  }

  /**
   * Instagram: settle a connection that needs an account choice onto every
   * account the operator ticked. The first settles this credential and each
   * further one becomes its own credential on the brand. The server checks
   * every id against the credential's own token and re-derives the profiles.
   */
  public async postSelectAccounts(
    credentialId: string,
    externalIds: string[],
  ): Promise<Credential[]> {
    return await this.instance
      .post<JsonApiResponseDocument>(`${credentialId}/select-account`, {
        externalIds,
      })
      .then((res) =>
        this.extractCollection<Partial<ICredential>>(res.data).map(
          (item) => new Credential(item),
        ),
      );
  }

  /** The Facebook Pages a pending connection can still choose. */
  public async getFacebookPages(
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<IFacebookPageCandidate[]> {
    return await this.instance
      .get<{ pages: IFacebookPageCandidate[] }>(`${credentialId}/pages`, {
        signal,
      })
      .then((res) => res.data.pages);
  }

  /**
   * Settle a pending Facebook connection onto the chosen Pages. The server
   * re-reads every id against the credential's own token.
   */
  public async postSelectPages(
    credentialId: string,
    pageIds: string[],
  ): Promise<Credential[]> {
    return await this.instance
      .post<JsonApiResponseDocument>(`${credentialId}/select-page`, {
        pageIds,
      })
      .then((res) =>
        this.extractCollection<Partial<ICredential>>(res.data).map(
          (item) => new Credential(item),
        ),
      );
  }

  /** Start a live video on the Page. The stream key comes back in this response only. */
  public async postStartFacebookLive(
    credentialId: string,
    body: { description?: string; title: string },
  ): Promise<IFacebookLiveVideo> {
    return await this.instance
      .post<IFacebookLiveVideo>(`${credentialId}/live`, body)
      .then((res) => res.data);
  }

  /** End a live video started from Genfeed. */
  public async postEndFacebookLive(
    credentialId: string,
    postId: string,
  ): Promise<IFacebookLiveVideo> {
    return await this.instance
      .post<IFacebookLiveVideo>(`${credentialId}/live/${postId}/end`)
      .then((res) => res.data);
  }

  /** The Google Business locations a pending connection can still choose. */
  public async getGoogleBusinessLocations(
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<IGoogleBusinessLocation[]> {
    return await this.instance
      .get<{ locations: IGoogleBusinessLocation[] }>(
        `${credentialId}/locations`,
        { signal },
      )
      .then((res) => res.data.locations);
  }

  /**
   * Settle a pending Google Business connection onto the chosen locations.
   * The server re-reads every id against the credential's own token.
   */
  public async postSelectLocations(
    credentialId: string,
    locationIds: string[],
  ): Promise<Credential[]> {
    return await this.instance
      .post<JsonApiResponseDocument>(`${credentialId}/select-location`, {
        locationIds,
      })
      .then((res) =>
        this.extractCollection<Partial<ICredential>>(res.data).map(
          (item) => new Credential(item),
        ),
      );
  }

  /** The Google Ads accounts a pending connection can still choose. */
  public async getGoogleAdsAccounts(
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<IGoogleAdsAccount[]> {
    return await this.instance
      .get<{ accounts: IGoogleAdsAccount[] }>(`${credentialId}/accounts`, {
        signal,
      })
      .then((res) => res.data.accounts);
  }

  /**
   * Settle a pending Google Ads connection onto the chosen account. The server
   * re-reads the id against the credential's own token.
   */
  public async postSelectGoogleAdsAccount(
    credentialId: string,
    customerId: string,
  ): Promise<Credential> {
    return await this.instance
      .post<JsonApiResponseDocument>(`${credentialId}/select-account`, {
        customerId,
      })
      .then(
        (res) =>
          new Credential(this.extractResource<Partial<ICredential>>(res.data)),
      );
  }

  async getSearchProperties(
    id: string,
    signal?: AbortSignal,
  ): Promise<GoogleSearchConsoleSite[]> {
    return (
      await this.instance.get<{ properties: GoogleSearchConsoleSite[] }>(
        `${id}/accounts`,
        { signal },
      )
    ).data.properties;
  }
  async selectSearchProperty(id: string, siteUrl: string): Promise<Credential> {
    const { data } = await this.instance.post<JsonApiResponseDocument>(
      `${id}/select-account`,
      { siteUrl },
    );
    return new Credential(this.extractResource<Partial<ICredential>>(data));
  }

  async searchReport(
    params: {
      brandId: string;
      days: number;
      siteUrl?: string;
      archive?: boolean;
      propertiesOnly?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<OrganicSearchResult> {
    // The panel handles reporting outages inline so the archive stays accessible.
    const options: AxiosRequestConfig & IHttpRequestOptions = {
      params,
      signal,
      handledErrorStatuses: [408, 429, 500, 502, 503, 504],
    };
    return (await this.instance.get<OrganicSearchResult>('report', options))
      .data;
  }
}
