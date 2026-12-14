export function formatProviderUsd(
  value: number | null,
  unresolvedLabel: string,
): string {
  return value === null
    ? unresolvedLabel
    : `$${value.toLocaleString('en-US', { maximumFractionDigits: 8 })} USD`;
}
