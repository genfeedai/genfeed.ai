/** Graph query values as axios sends them: numbers as numbers, ids as text. */
export function toMetaGraphParams(
  searchParams: URLSearchParams,
): Record<string, string | number> {
  return Object.fromEntries(
    [...searchParams.entries()].map(([key, value]) => {
      // Meta object IDs (id, campaign_id, adset_id, account_id, …) are opaque
      // string handles that frequently exceed Number.MAX_SAFE_INTEGER.
      // Coercing them to numbers silently corrupts large IDs and breaks the
      // Graph API, so ID-typed keys must always stay strings. Genuinely
      // numeric fields (budgets, ages, etc.) are still coerced for axios.
      if (key === 'id' || key === 'ids' || key.endsWith('_id')) {
        return [key, value];
      }

      const numericValue = Number(value);
      return [
        key,
        value.trim() !== '' && Number.isFinite(numericValue)
          ? numericValue
          : value,
      ];
    }),
  );
}
