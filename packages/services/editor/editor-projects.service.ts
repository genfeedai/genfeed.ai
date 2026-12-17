import { EditorProjectStatus, IngredientFormat } from '@genfeedai/contracts';
import type {
  ICreateEditorProjectDto,
  IEditorProject,
  IEditorProjectSettings,
  IPaginatedResponse,
  IUpdateEditorProjectDto,
} from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { getErrorStatus } from '@genfeedai/utils/error/json-api-status.util';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';
import { logger } from '@services/core/logger.service';
import { toPaginatedResponse } from '@services/core/paginated-response';
import type { AxiosRequestConfig } from 'axios';

const DEFAULT_FPS = 30;

// The workspace renders its own error state for these (a create alert and the
// list's retryable ErrorFallback), so the dev-only Error Debug modal must not
// cover it.
const SURFACE_HANDLED_SERVER_ERRORS: AxiosRequestConfig & IHttpRequestOptions =
  {
    handledErrorStatuses: [500, 502, 503, 504],
  };

/**
 * Service for editor project persistence.
 * Calls the backend /editor-projects API for CRUD operations.
 * Falls back to localStorage when the backend is unreachable.
 */
export class EditorProjectsService extends HTTPBaseService {
  private static instances: Map<string, EditorProjectsService> = new Map();

  private constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/editor-projects`, token);
  }

  static getInstance(token: string): EditorProjectsService {
    const existing = EditorProjectsService.instances.get(token);
    if (existing) {
      return existing;
    }

    const instance = new EditorProjectsService(token);
    EditorProjectsService.instances.set(token, instance);
    return instance;
  }

  private normalizeSettings(
    settings?: Partial<IEditorProjectSettings>,
  ): IEditorProjectSettings {
    return {
      backgroundColor: settings?.backgroundColor || '#000000',
      format: settings?.format || IngredientFormat.LANDSCAPE,
      fps: settings?.fps || DEFAULT_FPS,
      height: settings?.height || 1080,
      width: settings?.width || 1920,
    };
  }

  private mapOne(response: JsonApiResponseDocument): IEditorProject {
    const data = deserializeResource<Partial<IEditorProject>>(response);
    return this.normalizeProject(data);
  }

  private mapMany(response: JsonApiResponseDocument): IEditorProject[] {
    const items = deserializeCollection<Partial<IEditorProject>>(response);
    return items.map((item) => this.normalizeProject(item));
  }

  private normalizeProject(data: Partial<IEditorProject>): IEditorProject {
    return {
      brand: data.brand || undefined,
      createdAt: data.createdAt || new Date().toISOString(),
      id: data.id || '',
      isDeleted: data.isDeleted || false,
      isLocked: data.isLocked === true,
      name: data.name || 'Untitled Project',
      organization: data.organization || '',
      renderedVideo: data.renderedVideo || undefined,
      settings: this.normalizeSettings(data.settings),
      status: data.status || EditorProjectStatus.DRAFT,
      thumbnailUrl: data.thumbnailUrl || undefined,
      totalDurationFrames: data.totalDurationFrames || DEFAULT_FPS * 10,
      tracks: data.tracks || [],
      updatedAt: data.updatedAt || new Date().toISOString(),
      user: data.user || '',
    };
  }

  /**
   * Create a new editor project
   */
  async create(dto?: ICreateEditorProjectDto): Promise<IEditorProject> {
    const body: Record<string, unknown> = {
      name: dto?.name || 'Untitled Project',
      settings: {
        backgroundColor: dto?.settings?.backgroundColor || '#000000',
        format: dto?.settings?.format || IngredientFormat.LANDSCAPE,
        fps: dto?.settings?.fps || DEFAULT_FPS,
        height: dto?.settings?.height || 1080,
        width: dto?.settings?.width || 1920,
      },
      totalDurationFrames: dto?.totalDurationFrames ?? DEFAULT_FPS * 10,
    };
    // Never send explicit undefined/null — class-validator treats null as set.
    if (dto?.sourceVideoIds?.length) {
      body.sourceVideoIds = dto.sourceVideoIds;
    }
    if (dto?.tracks?.length) {
      body.tracks = dto.tracks;
    }

    try {
      const response = await this.instance
        .post<JsonApiResponseDocument>('', body, SURFACE_HANDLED_SERVER_ERRORS)
        .then((res) => res.data);

      const project = this.mapOne(response);
      logger.info('Created editor project', { projectId: project.id });
      return project;
    } catch (error: unknown) {
      const status = getErrorStatus(error);
      const data =
        error &&
        typeof error === 'object' &&
        'response' in error &&
        error.response &&
        typeof error.response === 'object' &&
        'data' in error.response
          ? (error.response as { data?: unknown }).data
          : undefined;
      logger.error('Failed to create editor project', {
        body,
        data,
        status,
      });
      throw error;
    }
  }

  /**
   * Find a project by ID
   */
  async findById(id: string): Promise<IEditorProject | null> {
    try {
      const response = await this.instance
        .get<JsonApiResponseDocument>(`/${id}`)
        .then((res) => res.data);

      return this.mapOne(response);
    } catch (error: unknown) {
      if (getErrorStatus(error) === 404) {
        return null;
      }
      logger.error('Failed to find editor project', error);
      return null;
    }
  }

  /**
   * Find one server page of the current user's projects, newest first.
   * Without a limit the API returns its default page size.
   */
  async findAll(
    query: { limit?: number; page?: number; search?: string } = {},
    signal?: AbortSignal,
  ): Promise<IEditorProject[]> {
    return (await this.findAllPage(query, signal)).items;
  }

  async findAllPage(
    query: { limit?: number; page?: number; search?: string } = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<IEditorProject>> {
    const response = await this.instance
      .get<JsonApiResponseDocument>('', {
        ...SURFACE_HANDLED_SERVER_ERRORS,
        params: {
          ...(query.limit ? { limit: query.limit } : {}),
          ...(query.page ? { page: query.page } : {}),
          ...(query.search ? { search: query.search } : {}),
          sort: '-updatedAt',
        },
        signal,
      })
      .then((res) => res.data);

    return toPaginatedResponse(this.mapMany(response), response);
  }

  /**
   * Update a project. `isKeepalive` sends the write through `fetch` with
   * `keepalive`, so a save started while the page unloads still lands.
   */
  async update(
    id: string,
    dto: IUpdateEditorProjectDto,
    options: { isKeepalive?: boolean } = {},
  ): Promise<IEditorProject> {
    const response = await this.instance
      .patch<JsonApiResponseDocument>(
        `/${id}`,
        dto,
        options.isKeepalive
          ? { adapter: 'fetch', fetchOptions: { keepalive: true } }
          : undefined,
      )
      .then((res) => res.data);

    const project = this.mapOne(response);
    logger.info('Updated editor project', { projectId: id });
    return project;
  }

  /**
   * Copy a project into a new editable draft (the way to edit a locked one)
   */
  async duplicate(id: string): Promise<IEditorProject> {
    const response = await this.instance
      .post<JsonApiResponseDocument>(`/${id}/duplicate`)
      .then((res) => res.data);

    const project = this.mapOne(response);
    logger.info('Duplicated editor project', {
      projectId: project.id,
      sourceProjectId: id,
    });
    return project;
  }

  /**
   * Soft delete a project
   */
  async delete(id: string): Promise<void> {
    await this.instance.delete(`/${id}`);
    logger.info('Deleted editor project', { projectId: id });
  }

  /**
   * Start a render job for a project
   */
  async render(id: string): Promise<{ jobId: string }> {
    const response = await this.instance
      .post<JsonApiResponseDocument>(`/${id}/render`)
      .then((res) => res.data);

    const data = deserializeResource<{ id: string }>(response);
    const jobId = data.id;
    logger.info('Render job started', { jobId, projectId: id });
    return { jobId };
  }

  /**
   * Clear all instances (useful for testing)
   */
  static clearInstances(): void {
    EditorProjectsService.instances.clear();
  }
}
