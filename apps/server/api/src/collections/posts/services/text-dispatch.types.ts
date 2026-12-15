/** One priced text call: the model that was quoted and the key that runs it. */
export interface TextDispatch {
  /** The organization's own provider key, when the call is not billed. */
  byokApiKey?: string;
  modelKey: string;
}
