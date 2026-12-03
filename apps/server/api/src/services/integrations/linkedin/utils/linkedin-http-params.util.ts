export function toHttpServiceParams(
  searchParams: URLSearchParams,
): Record<string, string | number> {
  return Object.fromEntries(
    [...searchParams.entries()].map(([key, value]) => {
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
