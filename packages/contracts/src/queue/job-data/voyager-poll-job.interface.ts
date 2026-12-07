/**
 * Voyager poll queue contract.
 *
 * A Voyager video job is polled from a durable job rather than from the request
 * that submitted it, so a restart after Voyager accepted the job resumes it
 * instead of losing the output. It follows the progressive delay curve of the
 * other poll queues (3s, 5s, 10s, then 15s).
 */
/** 62 attempts along the progressive curve preserves a 15-minute ceiling (903s). */
export const VOYAGER_POLL_MAX_ATTEMPTS = 62;

export interface VoyagerPollJobData {
  /** Attempt counter; the job reschedules itself with this incremented. */
  attempt: number;
  /** Voyager job id returned when Voyager accepted the job. */
  externalId: string;
  ingredientId: string;
  /** Organization whose own Voyager key started the job. */
  organizationId: string;
}
