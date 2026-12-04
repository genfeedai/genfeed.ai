type FormValue = string | FormValue[] | { [key: string]: FormValue };

const INDEX = /^\d+$/u;
const KEY_PART = /[^[\]]+|\[\]/gu;

function assign(
  target: Record<string, FormValue>,
  path: string[],
  value: string,
): void {
  let node: Record<string, FormValue> | FormValue[] = target;
  for (const [index, part] of path.entries()) {
    const isLast = index === path.length - 1;
    const next = path[index + 1];
    const key = Array.isArray(node) ? Number(part) : part;
    if (part === '[]' && Array.isArray(node)) {
      node.push(value);
      return;
    }
    if (isLast) {
      (node as Record<string | number, FormValue>)[key] = value;
      return;
    }
    const slot = (node as Record<string | number, FormValue | undefined>)[key];
    if (slot === undefined) {
      (node as Record<string | number, FormValue>)[key] =
        next === '[]' || INDEX.test(next ?? '') ? [] : {};
    }
    node = (node as Record<string | number, FormValue>)[key] as
      | Record<string, FormValue>
      | FormValue[];
  }
}

/** Parses a Stripe form-encoded body: `items[0][price]=p&expand[]=customer`. */
export function parseStripeForm(body: string): Record<string, FormValue> {
  const result: Record<string, FormValue> = {};
  for (const [rawKey, value] of new URLSearchParams(body)) {
    const path = [...rawKey.matchAll(KEY_PART)].map((match) => match[0]);
    if (path.length > 0) {
      assign(result, path, value);
    }
  }
  return result;
}

export function asString(value: FormValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function toFormRecord(
  value: FormValue | undefined,
): Record<string, FormValue> {
  return value !== undefined &&
    typeof value === 'object' &&
    !Array.isArray(value)
    ? value
    : {};
}

export function asList(value: FormValue | undefined): FormValue[] {
  if (Array.isArray(value)) {
    return value;
  }
  return value !== undefined && typeof value === 'object'
    ? Object.values(value)
    : [];
}

export type { FormValue };
