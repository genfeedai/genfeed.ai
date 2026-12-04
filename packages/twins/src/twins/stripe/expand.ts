import { nowSeconds, type StripeObject, type StripeState } from './state.js';

function lookup(state: StripeState, id: string): StripeObject | undefined {
  const tables: Array<[string, Record<string, StripeObject>]> = [
    ['cus_', state.customers],
    ['price_', state.prices],
    ['prod_', state.products],
    ['seti_', state.setupIntents],
    ['pm_', state.paymentMethods],
    ['ch_', state.charges],
    ['txn_', state.balanceTransactions],
    ['pi_', state.paymentIntents],
    ['in_', state.invoices],
    ['sub_', state.subscriptions],
  ];
  const table = tables.find(([prefix]) => id.startsWith(prefix));
  return (table?.[1] as Record<string, StripeObject> | undefined)?.[id];
}

function expandAt(state: StripeState, value: unknown, path: string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => expandAt(state, entry, path));
  }
  if (path.length === 0) {
    return typeof value === 'string' ? (lookup(state, value) ?? value) : value;
  }
  if (typeof value === 'string') {
    const resolved = lookup(state, value);
    return resolved ? expandAt(state, resolved, path) : value;
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  const [head, ...rest] = path;
  const record = value as Record<string, unknown>;
  return { ...record, [head]: expandAt(state, record[head], rest) };
}

/** Honors `expand[]=customer` and nested paths such as `items.data.price`. */
export function expand<Resource extends StripeObject>(
  state: StripeState,
  resource: Resource,
  paths: readonly string[],
): Resource {
  return paths.reduce(
    (current, path) => expandAt(state, current, path.split('.')) as Resource,
    resource,
  );
}

export function listOf(
  data: unknown[],
  url: string,
  limit = 10,
): Record<string, unknown> {
  return {
    data: data.slice(0, limit),
    has_more: data.length > limit,
    object: 'list',
    url,
  };
}

export { nowSeconds };
