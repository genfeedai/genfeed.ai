/**
 * Whether a check on generated output only records what it found (`observe`) or
 * may also have Genfeed repair the result once (`repair`).
 */
export type OutputCheckMode = 'observe' | 'repair';

/**
 * - `passed`: nothing wrong was found.
 * - `failed`: something was found and it is still there.
 * - `repaired`: something was found and Genfeed's one repair fixed it.
 * - `unavailable`: the check could not finish; it says nothing about the result.
 * - `skipped`: the organization switched the check off.
 */
export type OutputCheckState =
  | 'failed'
  | 'passed'
  | 'repaired'
  | 'skipped'
  | 'unavailable';

export type ScriptCheckFailureCode =
  | 'banned_wording'
  | 'cut_off'
  | 'empty'
  | 'missing_call_to_action'
  | 'off_topic'
  | 'too_long'
  | 'too_short'
  | 'unsupported_claim'
  | 'wrong_product';

export interface ScriptCheckFailure {
  code: ScriptCheckFailureCode;
  /** What is wrong, in a sentence a person can act on. */
  detail: string;
}

export interface ScriptCheck {
  /** What is wrong with the returned script; empty unless `failed`. */
  failures: ScriptCheckFailure[];
  state: OutputCheckState;
}
