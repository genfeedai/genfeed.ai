import type {
  JsonApiCollectionResponse,
  JsonApiMeta,
} from '@genfeedai/contracts/interfaces';

export interface SkillsProRegistryEntryDto {
  category: string;
  description: string;
  id: string;
  name: string;
  slug: string;
  version: string;
}

interface SkillsProRegistryEntryAttributes {
  category: string;
  description: string;
  name: string;
  slug: string;
  version: string;
}

interface SkillsProRegistryMeta extends JsonApiMeta {
  bundlePrice: number;
  updatedAt: string;
}

export interface SkillsProRegistryCatalogDto extends SkillsProRegistryMeta {
  skills: SkillsProRegistryEntryDto[];
}

export interface SkillsProRegistryResponse
  extends JsonApiCollectionResponse<SkillsProRegistryEntryAttributes> {
  meta: SkillsProRegistryMeta;
}

export interface SkillsProStorefrontEntryDto {
  category: string;
  description: string;
  name: string;
  slug: string;
  version: string;
}

/** Public marketing and CLI listing projection; omits private storage fields. */
export interface SkillsProStorefrontCatalogDto {
  bundlePrice: number;
  skills: SkillsProStorefrontEntryDto[];
  updatedAt: string;
}
