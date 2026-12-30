import type { TurboRunItemTypedRow } from '@api/services/turbo-run/turbo-run.types';

/** The given items as the `turbo_run_items` rows a run query loads. */
export function turboRunItemRows(
  items: readonly object[],
): TurboRunItemTypedRow[] {
  return items.map((item) => ({
    assigneeId: null,
    data: { ...item },
    isDeleted: false,
  }));
}

/** Each item as the last recorded `turboRunItem.upsert` left it. */
export function writtenTurboRunItems(upsert: {
  mock: { calls: unknown[][] };
}): Array<{ [field: string]: unknown; error?: string; status?: string }> {
  const items = new Map<string, Record<string, unknown>>();
  for (const [args] of upsert.mock.calls) {
    const { create } = args as {
      create: { data: Record<string, unknown>; id: string };
    };
    items.set(create.id, create.data);
  }
  return [...items.values()];
}
