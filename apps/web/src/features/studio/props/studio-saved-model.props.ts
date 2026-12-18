import type { SavedMediaModels } from '@genfeedai/agent/utils/generation-model-choice.util';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { GenerationSetup } from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import type {
  StudioPlaygroundSettings,
  StudioPlaygroundType,
} from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';

export interface StudioSavedModelParams {
  brand: SavedMediaModels | null | undefined;
  /** A video request with an image or an end frame uses the image-to-video default. */
  hasImageInput: boolean;
  isAdvancedMode: boolean;
  isModelCatalogReady: boolean;
  models: readonly IModel[];
  organization: SavedMediaModels | null | undefined;
  personal: SavedMediaModels | null | undefined;
  settings: StudioPlaygroundSettings;
  sources: GenerationSetup['sources'];
  type: StudioPlaygroundType;
}
