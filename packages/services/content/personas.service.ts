import type { PersonaAvailabilityMode } from '@genfeedai/contracts';
import { MAX_CHARACTER_REFERENCE_USAGE_LOOKUP } from '@genfeedai/contracts/constants';
import type {
  BrandCharacterListItem,
  CharacterAvailabilityInput,
  CharacterGrantInput,
  CharacterGrantItem,
  CharacterImageInspection,
  CharacterMergePreview,
  CharacterReferenceItem,
  CharacterReferenceUsage,
  CharacterUsage,
  ComposeCharacterSheetPromptInput,
  ComposeCharacterSheetPromptResult,
  CreatePersonaFromSheetInput,
  GrantableOrganization,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import { BaseService } from '@services/core/base.service';
import {
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export class Persona {
  availabilityMode?: PersonaAvailabilityMode;
  availableBrandCount?: number;
  availableBrandIds?: string[];
  avatarIngredientId?: string | null;
  handle?: string | null;
  id!: string;
  grantedByOrganizationName?: string | null;
  isGranted?: boolean;
  isShared?: boolean;
  label!: string;
  owningBrandId?: string | null;
  owningBrandName?: string | null;
  /** Ordered reference images; index 0 is the primary (`avatarIngredientId`). */
  referenceIngredientIds?: string[];
  voiceIngredientId?: string | null;

  constructor(partial: Partial<Persona>) {
    Object.assign(this, partial);
  }
}

function toCharacterListItems(rows: Persona[]): BrandCharacterListItem[] {
  return rows.map((row) => ({
    availabilityMode: row.availabilityMode,
    availableBrandCount: row.availableBrandCount,
    availableBrandIds: row.availableBrandIds,
    avatarIngredientId: row.avatarIngredientId,
    handle: row.handle,
    id: row.id,
    grantedByOrganizationName: row.grantedByOrganizationName,
    isGranted: row.isGranted,
    isShared: row.isShared,
    label: row.label,
    owningBrandId: row.owningBrandId,
    owningBrandName: row.owningBrandName,
    referenceIngredientIds:
      row.referenceIngredientIds ??
      (row.avatarIngredientId ? [row.avatarIngredientId] : []),
    voiceIngredientId: row.voiceIngredientId,
  }));
}

export class PersonasService extends BaseService<
  Persona,
  Partial<Persona>,
  Partial<Persona>
> {
  constructor(token: string) {
    super('/personas', token, Persona);
  }

  public static getInstance(token: string): PersonasService {
    return BaseService.getDataServiceInstance(PersonasService, token);
  }

  /**
   * One character page with metadata from the same response. A blank search
   * lists every character.
   */
  async listCharactersPage(
    {
      search,
      ...query
    }: {
      allBrands?: boolean;
      limit?: number;
      page?: number;
      search?: string;
    } = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<BrandCharacterListItem>> {
    const text = search?.trim();
    const page = await this.findAllPage(
      text ? { ...query, search: text } : query,
      signal,
    );
    return { ...page, items: toCharacterListItems(page.items) };
  }

  /**
   * With `page`, returns the rows from that single server page. Without it,
   * returns every character across all
   * pages so pickers never silently stop at the API default of 10.
   */
  async listCharacters(
    query: { limit?: number; page?: number } = {},
    signal?: AbortSignal,
  ): Promise<BrandCharacterListItem[]> {
    return toCharacterListItems(
      query.page
        ? await this.findAll(query, signal)
        : await this.findAllPages({}, signal),
    );
  }

  /**
   * Every character the active brand can use, across all server pages. The
   * Library character filter can narrow the read to one brand, and the
   * organization page widens it to every brand.
   */
  async listAllCharacters(
    options: {
      allBrands?: boolean;
      brandId?: string;
      signal?: AbortSignal;
    } = {},
  ): Promise<BrandCharacterListItem[]> {
    return toCharacterListItems(
      await this.findAllPages(
        {
          ...(options.allBrands ? { allBrands: true } : {}),
          ...(options.brandId ? { brandId: options.brandId } : {}),
        },
        options.signal,
      ),
    );
  }

  async updateAvailability(
    id: string,
    input: CharacterAvailabilityInput,
  ): Promise<Persona> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${id}/availability`,
      input,
    );
    return deserializeResource<Persona>(response.data);
  }

  async listGrantableOrganizations(): Promise<GrantableOrganization[]> {
    const response = await this.instance.get<{
      organizations: GrantableOrganization[];
    }>('/grantable-organizations');
    return response.data.organizations;
  }

  async listGrants(id: string): Promise<CharacterGrantItem[]> {
    const response = await this.instance.get<{ grants: CharacterGrantItem[] }>(
      `/${id}/grants`,
    );
    return response.data.grants;
  }

  async grantToOrganization(
    id: string,
    input: CharacterGrantInput,
  ): Promise<void> {
    await this.instance.post(`/${id}/grants`, input);
  }

  async revokeGrant(id: string, grantId: string): Promise<void> {
    await this.instance.delete(`/${id}/grants/${grantId}`);
  }

  async moveOwnership(id: string, brandId: string): Promise<Persona> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${id}/owner`,
      { brandId },
    );
    return deserializeResource<Persona>(response.data);
  }

  async listReferences(id: string): Promise<CharacterReferenceItem[]> {
    const response = await this.instance.get<{
      data: CharacterReferenceItem[];
    }>(`/${id}/references`);
    return response.data.data;
  }

  /** Appends Library images as references; images already referenced are skipped. */
  async addReferences(
    id: string,
    ingredientIds: string[],
  ): Promise<CharacterReferenceItem[]> {
    const response = await this.instance.post<{
      data: CharacterReferenceItem[];
    }>(`/${id}/references`, { ingredientIds });
    return response.data.data;
  }

  /** Persists the order; `ingredientIds` must list every current reference once. */
  async reorderReferences(
    id: string,
    ingredientIds: string[],
  ): Promise<CharacterReferenceItem[]> {
    const response = await this.instance.put<{
      data: CharacterReferenceItem[];
    }>(`/${id}/references`, { ingredientIds });
    return response.data.data;
  }

  async removeReference(
    id: string,
    ingredientId: string,
  ): Promise<CharacterReferenceItem[]> {
    const response = await this.instance.delete<{
      data: CharacterReferenceItem[];
    }>(`/${id}/references/${ingredientId}`);
    return response.data.data;
  }

  /**
   * The characters that use each asset as a reference image. The endpoint caps
   * one lookup, so a larger selection goes out in several requests.
   */
  async findReferenceUsage(
    ingredientIds: string[],
    signal?: AbortSignal,
  ): Promise<CharacterReferenceUsage[]> {
    const ids = [...new Set(ingredientIds)];
    const usage: CharacterReferenceUsage[] = [];

    for (
      let start = 0;
      start < ids.length;
      start += MAX_CHARACTER_REFERENCE_USAGE_LOOKUP
    ) {
      const response = await this.instance.post<{
        data: CharacterReferenceUsage[];
      }>(
        '/reference-usage',
        {
          ingredientIds: ids.slice(
            start,
            start + MAX_CHARACTER_REFERENCE_USAGE_LOOKUP,
          ),
        },
        { signal },
      );
      usage.push(...response.data.data);
    }

    return usage;
  }

  /** What still uses a character, read before it is deleted. */
  async getUsage(id: string, signal?: AbortSignal): Promise<CharacterUsage> {
    const response = await this.instance.get<{ data: CharacterUsage }>(
      `/${id}/usage`,
      { signal },
    );
    return response.data.data;
  }

  /** What merging `duplicateId` into the character would do. */
  async previewMerge(
    id: string,
    duplicateId: string,
    signal?: AbortSignal,
  ): Promise<CharacterMergePreview> {
    const response = await this.instance.get<{ data: CharacterMergePreview }>(
      `/${id}/merge`,
      { params: { duplicateId }, signal },
    );
    return response.data.data;
  }

  /** Moves everything from `duplicateId` to the character and deletes the duplicate. */
  async mergeInto(id: string, duplicateId: string): Promise<void> {
    await this.instance.post(`/${id}/merge`, { duplicateId });
  }

  async inspectImage(assetId: string): Promise<CharacterImageInspection> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      '/inspect-image',
      { assetId },
    );
    return deserializeResource<CharacterImageInspection>(response.data);
  }

  async composeSheetPrompt(
    input: ComposeCharacterSheetPromptInput,
  ): Promise<ComposeCharacterSheetPromptResult> {
    const response = await this.instance.post<{ prompt: string }>(
      '/sheet-prompt',
      input,
    );
    return { prompt: response.data.prompt };
  }

  async createFromSheet(input: CreatePersonaFromSheetInput): Promise<Persona> {
    const response = await this.instance.post<{ data: Persona }>(
      '/from-sheet',
      input,
    );
    return new Persona(response.data.data);
  }
}
