import type {
  AdMultiplierAccounts,
  AdMultiplierQuote,
  AdMultiplierRun,
  AdMultiplierSelection,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';
import type { AxiosRequestConfig } from 'axios';

/** The dialog shows these refusals next to the price. */
const REFUSAL_OPTIONS: AxiosRequestConfig & IHttpRequestOptions = {
  handledErrorStatuses: [400, 402, 409],
};

function runsPath(brandId: string, ...segments: string[]): string {
  return [
    '/brands',
    encodeURIComponent(brandId),
    'ad-multiplier-runs',
    ...segments.map(encodeURIComponent),
  ].join('/');
}

/** Versions of one ad or video: people x languages. */
export class AdMultiplierRunsService extends HTTPBaseService {
  constructor(token: string) {
    super(EnvironmentService.apiEndpoint, token);
  }

  static getInstance(token: string): AdMultiplierRunsService {
    return HTTPBaseService.getBaseServiceInstance(
      AdMultiplierRunsService,
      token,
    ) as AdMultiplierRunsService;
  }

  /** Which supplier accounts languages and new voices can run on. */
  async readAccounts(
    brandId: string,
    signal?: AbortSignal,
  ): Promise<AdMultiplierAccounts> {
    const response = await this.instance.get<AdMultiplierAccounts>(
      runsPath(brandId, 'accounts'),
      { signal },
    );
    return response.data;
  }

  /** The most a selection can cost. Nothing is reserved or started. */
  async quote(
    brandId: string,
    selection: AdMultiplierSelection,
    signal?: AbortSignal,
  ): Promise<AdMultiplierQuote> {
    const response = await this.instance.post<AdMultiplierQuote>(
      runsPath(brandId, 'quote'),
      selection,
      { ...REFUSAL_OPTIONS, signal },
    );
    return response.data;
  }

  start(
    brandId: string,
    input: {
      clientRequestId: string;
      inputHash: string;
      selection: AdMultiplierSelection;
    },
  ): Promise<AdMultiplierRun> {
    return this.write(runsPath(brandId), input);
  }

  async list(
    brandId: string,
    sourceVideoId: string,
    signal?: AbortSignal,
  ): Promise<AdMultiplierRun[]> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      runsPath(brandId),
      { params: { sourceVideoId }, signal },
    );
    return deserializeCollection<AdMultiplierRun>(response.data);
  }

  /** Records what finished since the last look. */
  reconcile(brandId: string, runId: string): Promise<AdMultiplierRun> {
    return this.write(runsPath(brandId, runId, 'reconcile'), {});
  }

  retry(
    brandId: string,
    runId: string,
    versionId: string,
    credits: number,
  ): Promise<AdMultiplierRun> {
    return this.write(
      runsPath(brandId, runId, 'versions', versionId, 'retry'),
      { credits },
    );
  }

  keep(
    brandId: string,
    runId: string,
    versionId: string,
    isKept: boolean,
  ): Promise<AdMultiplierRun> {
    return this.write(runsPath(brandId, runId, 'versions', versionId, 'keep'), {
      isKept,
    });
  }

  private async write(path: string, body: unknown): Promise<AdMultiplierRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      path,
      body,
      REFUSAL_OPTIONS,
    );
    return deserializeResource<AdMultiplierRun>(response.data);
  }
}
