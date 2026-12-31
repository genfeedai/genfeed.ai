/**
 * Every 15 minutes: a revoke Google did not confirm and a deletion that failed
 * are tried again long before YouTube's limits.
 */
export const YOUTUBE_DATA_RETENTION_SCHEDULE = '7,22,37,52 * * * *';
