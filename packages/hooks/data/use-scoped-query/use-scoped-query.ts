import { resolveQueryLoading } from '@hooks/data/query-loading/query-loading';
import {
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
  useQuery,
} from '@tanstack/react-query';

export interface ReadGate {
  /** Whether this surface wants the read. False keeps an unused read idle. */
  enabled?: boolean;
  /** Whether the requested read has its scope and identity. False holds it. */
  isReady?: boolean;
}

// isLoading also describes the gate, so it no longer discriminates query status.
type WithScopedLoading<TResult> = {
  [K in keyof TResult]: K extends 'isLoading' ? boolean : TResult[K];
};

export type ScopedQueryResult<TData> = WithScopedLoading<
  UseQueryResult<TData, Error>
>;

/** A held read stays loading until it can start. Once ready, React Query owns
 * loading, including cache hits, background refreshes and errors. */
export function useScopedQuery<TData>({
  enabled = true,
  isReady = true,
  ...options
}: Omit<UseQueryOptions<TData, Error, TData, QueryKey>, 'enabled'> &
  ReadGate): ScopedQueryResult<TData> {
  const query = useQuery({ ...options, enabled: enabled && isReady });
  if (enabled && isReady) return query;
  // Spreading the result subscribes to every tracked React Query property.
  return new Proxy(query, {
    get(target, key) {
      return key === 'isLoading'
        ? enabled && resolveQueryLoading(target, !isReady)
        : Reflect.get(target, key);
    },
  });
}
