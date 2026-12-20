/** Share of a spending limit already used, from 0 to 100; 0 without a limit. */
export function getLimitPercentUsed(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
}
