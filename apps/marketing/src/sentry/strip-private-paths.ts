import { hasPrivatePath } from '@genfeedai/helpers/security/private-path.helper';
import type { Event } from '@sentry/nextjs';

type EventWithPaths = Pick<Event, 'breadcrumbs' | 'contexts' | 'request'>;

function isPrivate(value: unknown): boolean {
  return typeof value === 'string' && hasPrivatePath(value);
}

/**
 * Keep an error on a private page, such as a paid order, and take the page's
 * address off it. The SDK puts that address in the request URL, in headers
 * such as `referer`, and in the `nextjs` context of a server error.
 */
export function stripPrivatePaths<TEvent extends EventWithPaths>(
  event: TEvent,
): TEvent {
  const { request } = event;
  const nextjs = event.contexts?.nextjs;

  if (nextjs && isPrivate(nextjs.request_path)) {
    delete nextjs.request_path;
  }
  if (request && isPrivate(request.url)) {
    delete request.url;
    delete request.query_string;
  }
  for (const [name, value] of Object.entries(request?.headers ?? {})) {
    if (isPrivate(value)) {
      delete request?.headers?.[name];
    }
  }

  // A server error keeps the calls made before it, such as the invite read.
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.filter(
      (breadcrumb) =>
        !Object.values(breadcrumb.data ?? {}).some(isPrivate) &&
        !isPrivate(breadcrumb.message),
    );
  }

  return event;
}
