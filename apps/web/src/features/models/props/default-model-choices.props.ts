import type { IFieldOption, IModel } from '@genfeedai/contracts/interfaces';

/** One default-model setting, with the models its organization can run. */
export interface DefaultModelChoiceScope {
  /** The setting. Only some of them can hold a result. */
  field: string;
  /** The media models the setting can run. Writing settings have none. */
  models?: readonly IModel[];
  /** The exact models on offer: labels to read, keys to save. */
  options: readonly IFieldOption[];
}

export interface DefaultModelSelectItemsProps extends DefaultModelChoiceScope {
  /** The saved result or model key. It stays listed when it is unavailable. */
  savedKey: string;
}
