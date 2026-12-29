import { TagScope } from '@genfeedai/contracts';
import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type { ITagColorSwatch } from '@genfeedai/contracts/interfaces';
import { Tag } from '@genfeedai/models/content/tag.model';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';
import { logger } from '@services/core/logger.service';
import { serializeRequest } from '@services/core/request-serializers';

export class TagsService extends BaseService<Tag> {
  constructor(token: string) {
    super(API_ENDPOINTS.TAGS, token, Tag);
  }

  public static getInstance(token: string): TagsService {
    return BaseService.getDataServiceInstance(TagsService, token);
  }

  /**
   * The tags one brand can use (#6011): its own brand tags, organization-wide
   * tags and legacy default tags, each with how many of the brand's assets
   * carry it. Omit `brandId` for the active brand.
   */
  async findLibraryTags(
    options: { brandId?: string; search?: string; signal?: AbortSignal } = {},
  ): Promise<Tag[]> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      'library',
      {
        params: { brandId: options.brandId, search: options.search },
        signal: options.signal,
      },
    );

    return this.mapMany(response.data);
  }

  /**
   * Create a tag in the active brand, or organization-wide with
   * `scope: 'organization'`. A label that already exists in the same scope
   * returns that tag instead of a duplicate. Without a `color` the API picks
   * one from the palette.
   */
  async createLibraryTag(
    label: string,
    scope: TagScope.BRAND | TagScope.ORGANIZATION = TagScope.BRAND,
    color?: ITagColorSwatch,
  ): Promise<Tag> {
    return await this.post({
      ...(color
        ? { backgroundColor: color.backgroundColor, textColor: color.textColor }
        : {}),
      label: label.trim(),
      scope,
    });
  }

  async removeTag(tagId: string): Promise<void> {
    const url = `DELETE /tags/${tagId}`;
    try {
      await this.instance.delete(tagId);
      logger.info(`${url} success`);
    } catch (error) {
      logger.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Update a tag label
   */
  async updateTag(tagId: string, label: string): Promise<Tag> {
    const url = `PATCH /tags/${tagId}`;
    try {
      // Serialize the data before sending
      const serializedData = await serializeRequest('TagSerializer', { label });
      const response = await this.instance.patch<JsonApiResponseDocument>(
        tagId,
        serializedData,
      );
      return await this.mapOne(response.data);
    } catch (error) {
      logger.error(`${url} failed`, error);
      throw error;
    }
  }
}
