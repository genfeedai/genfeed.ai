import type { Timeframe } from '@genfeedai/contracts';
import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  INewsDraftRequest,
  INewsDraftResult,
  INewsRadar,
  NewsDraftKind,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';

const DRAFT_PATHS: Record<NewsDraftKind, string> = {
  article: 'draft-articles',
  image: 'draft-images',
  post: 'draft-posts',
};

/** A draft waits for its text model, which outlasts the default timeout. */
const DRAFT_TIMEOUT_MS = 600_000;

/** The news ranked on a brand's niche, and the drafts made from one story. */
export class NewsService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}${API_ENDPOINTS.NEWS}`, token);
  }

  public static getInstance(token: string): NewsService {
    return HTTPBaseService.getBaseServiceInstance(
      NewsService,
      token,
    ) as NewsService;
  }

  public async getRadar(
    params: { brandId: string; timeframe?: Timeframe },
    signal?: AbortSignal,
  ): Promise<INewsRadar> {
    const response = await this.instance.get<INewsRadar>('', {
      params,
      signal,
    });
    return response.data;
  }

  public async draft(
    kind: NewsDraftKind,
    request: INewsDraftRequest,
  ): Promise<INewsDraftResult> {
    const response = await this.instance.post<INewsDraftResult>(
      DRAFT_PATHS[kind],
      request,
      { timeout: DRAFT_TIMEOUT_MS },
    );
    return response.data;
  }
}
