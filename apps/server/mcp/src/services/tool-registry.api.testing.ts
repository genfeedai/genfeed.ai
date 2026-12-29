import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ClientService } from '@mcp/services/client.service';
import type { HttpService } from '@nestjs/axios';
import axios, {
  AxiosError,
  AxiosHeaders,
  type CreateAxiosDefaults,
  type InternalAxiosRequestConfig,
} from 'axios';

interface ApiRequest {
  body?: unknown;
  headers: AxiosHeaders;
  params?: Record<string, unknown>;
  /** `POST /campaigns` */
  route: string;
}

/** Answers one request; throw an {@link ApiRefusal} to refuse it. */
type ApiRoute = (request: ApiRequest) => unknown;

export class ApiRefusal extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(detail);
  }
}

/**
 * The real MCP client in front of an API kept in memory. `requests` is what
 * the MCP server sent, in order: an empty list means nothing left the process.
 */
export function createApi(routes: Record<string, ApiRoute>) {
  const requests: ApiRequest[] = [];
  const logger = createMockLogger();

  const adapter = async (config: InternalAxiosRequestConfig) => {
    const request: ApiRequest = {
      body:
        typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
      headers: AxiosHeaders.from(config.headers),
      params: config.params,
      route: `${config.method?.toUpperCase()} ${config.url}`,
    };
    requests.push(request);
    const respond = (status: number, data: unknown) => ({
      config,
      data,
      headers: {},
      status,
      statusText: '',
    });
    try {
      const route = routes[request.route];
      if (!route) throw new ApiRefusal(404, `No route ${request.route}`);
      return respond(200, await route(request));
    } catch (error: unknown) {
      if (!(error instanceof ApiRefusal)) throw error;
      throw new AxiosError(
        error.message,
        undefined,
        config,
        undefined,
        respond(error.status, { errors: [{ detail: error.message }] }),
      );
    }
  };

  const client = new ClientService(
    logger,
    {
      axiosRef: {
        create: (defaults: CreateAxiosDefaults) =>
          axios.create({ ...defaults, adapter }),
      },
    } as unknown as HttpService,
    asConfigService({
      get: (name: string) =>
        ({
          GENFEEDAI_API_KEY: 'test-api-key',
          GENFEEDAI_API_URL: 'https://api.example.test',
        })[name],
    }),
  );

  return {
    client,
    logger,
    requests,
    /** The routes that were called, without their contents. */
    sent: () => requests.map(({ route }) => route),
  };
}
