export function emptyStyleToNull(style?: string): string | null | undefined {
  return style === '' ? null : style;
}

export function optionalBrandString(
  value: string | null | undefined,
): string | undefined {
  return value ?? undefined;
}

export function brandPromptLabel(label: string | null | undefined): string {
  return label ?? 'Brand';
}
