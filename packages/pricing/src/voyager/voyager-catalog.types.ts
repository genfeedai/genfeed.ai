/** What one Voyager price point depends on, for example `{ resolution: '720p' }`. */
export type VoyagerPriceSelector = Readonly<
  Record<string, string | number | boolean>
>;

export interface VoyagerPricePoint {
  credits: number;
  label: string;
  when: VoyagerPriceSelector;
}

/** `example` is a typical request; `rate` is a flat rate per unit. */
export type VoyagerPriceBasis = 'example' | 'rate';

export interface VoyagerModelPrice {
  asOf: string | null;
  basis: VoyagerPriceBasis;
  estimatedCharge: number | null;
  estimatedChargeMax: number | null;
  points: readonly VoyagerPricePoint[];
  /** Billed unit of `credits`: `second`, `image`, `minute`, `megapixel`, `request`, `1k_chars`... */
  unit: string;
}

export interface VoyagerCatalogModel {
  id: string;
  name: string;
  operations: readonly string[];
  /** Null when Voyager lists no price for the model. */
  price: VoyagerModelPrice | null;
  /** Lowest Voyager plan that can run the model; null when none is required. */
  requiredPlan: string | null;
  status: string;
  /** Voyager's own grouping: image, video, speech, music, sound_effect, 3d. */
  type: string;
}

export interface VoyagerCatalog {
  /** ISO date the catalog was read from Voyager's model list. */
  fetchedAt: string;
  models: readonly VoyagerCatalogModel[];
}
