import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  NicheCaptionOpenings,
  OutlierFormats,
  OutlierLibraryListParams,
  OutlierLibraryPostResponse,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export interface OutlierLibraryPage {
  captionOpenings: NicheCaptionOpenings | null;
  docs: OutlierLibraryPostResponse[];
  formats: OutlierFormats;
  limit: number;
  page: number;
  total: number;
}

/** The outlier library: other creators' public posts that beat their usual views. */
export class OutlierLibraryService extends HTTPBaseService {
  constructor(token: string) {
    super(
      `${EnvironmentService.apiEndpoint}${API_ENDPOINTS.OUTLIER_LIBRARY}`,
      token,
    );
  }

  public static getInstance(token: string): OutlierLibraryService {
    return HTTPBaseService.getBaseServiceInstance(
      OutlierLibraryService,
      token,
    ) as OutlierLibraryService;
  }

  public async listPosts(
    params: OutlierLibraryListParams,
    signal?: AbortSignal,
  ): Promise<OutlierLibraryPage> {
    // A list is sent as `niche=pets,food`: the API reads one comma list.
    const { accountSize, niche, type, videoFormat, ...rest } = params;
    const response = await this.instance.get<
      JsonApiResponseDocument & {
        meta: {
          captionOpenings: NicheCaptionOpenings | null;
          formats: OutlierFormats;
        };
      }
    >('', {
      params: {
        ...rest,
        ...(accountSize?.length ? { accountSize: accountSize.join(',') } : {}),
        ...(niche?.length ? { niche: niche.join(',') } : {}),
        ...(type?.length ? { type: type.join(',') } : {}),
        ...(videoFormat?.length ? { videoFormat: videoFormat.join(',') } : {}),
      },
      signal,
    });
    const docs = deserializeCollection<OutlierLibraryPostResponse>(
      response.data,
    );
    const pagination = response.data.links?.pagination;
    return {
      captionOpenings: response.data.meta.captionOpenings,
      docs,
      formats: response.data.meta.formats,
      limit: pagination?.limit ?? params.limit ?? 50,
      page: pagination?.page ?? params.page ?? 1,
      total: pagination?.total ?? docs.length,
    };
  }
}
