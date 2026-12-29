/** Characters whose handle or label contains the search text. */
export function personaSearchWhere(search: string) {
  return {
    OR: [
      { handle: { contains: search, mode: 'insensitive' as const } },
      { label: { contains: search, mode: 'insensitive' as const } },
    ],
  };
}
