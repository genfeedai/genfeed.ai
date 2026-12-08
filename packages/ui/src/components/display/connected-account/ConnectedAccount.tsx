'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ConnectedAccountProps } from '@genfeedai/props/ui/display/connected-account.props';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import Link from 'next/link';
import type { ReactNode } from 'react';
import ConnectedAccountAvatar from './ConnectedAccountAvatar';
import { getConnectedAccountText } from './connected-account.util';

/**
 * The one way Genfeed shows a connected social account: its real avatar with
 * the platform logo on the corner, then its `@handle`. Filters, pickers,
 * channel chips, inbox rows, the calendar, settings and analytics all render
 * this, so an account never looks different from one surface to the next.
 */
export default function ConnectedAccount({
  account,
  className,
  handleHref,
  layout = 'inline',
  meta,
  nameHref,
  size = 'md',
}: ConnectedAccountProps) {
  const { handle, name, platformLabel, primary } =
    getConnectedAccountText(account);

  if (layout === 'inline') {
    return (
      <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
        <ConnectedAccountAvatar account={account} isDecorative size={size} />
        <SimpleTooltip label={primary}>
          <span className="truncate">{primary}</span>
        </SimpleTooltip>
      </span>
    );
  }

  const title = name ?? primary;
  const subtitle = name ? (handle ?? platformLabel) : platformLabel;
  // Without a name the handle is the title; it then leads to the profile, and
  // the brand link has no text to sit on.
  const titleNode = name
    ? withLink(title, nameHref, 'app')
    : handle && handleHref
      ? withLink(title, handleHref, 'profile')
      : withLink(title, nameHref, 'app');
  const subtitleNode =
    name && handle ? withLink(subtitle, handleHref, 'profile') : subtitle;

  return (
    <span className={cn('flex min-w-0 items-center gap-3', className)}>
      <ConnectedAccountAvatar account={account} isDecorative size={size} />
      <span className="min-w-0 text-left leading-tight">
        <SimpleTooltip label={title}>
          <span className="block truncate text-sm font-medium">
            {titleNode}
          </span>
        </SimpleTooltip>
        <SimpleTooltip label={subtitle}>
          <span className="block truncate text-xs text-muted-foreground">
            {subtitleNode}
            {meta ? <> · {meta}</> : null}
          </span>
        </SimpleTooltip>
      </span>
    </span>
  );
}

const LINK_CLASS_NAME = 'underline-offset-2 hover:underline';

function withLink(
  text: string,
  href: string | undefined,
  kind: 'app' | 'profile',
): ReactNode {
  if (!href) {
    return text;
  }

  // A profile is on another site: always a new tab, never the app's own window.
  return kind === 'app' ? (
    <Link className={LINK_CLASS_NAME} href={href}>
      {text}
    </Link>
  ) : (
    <a
      className={LINK_CLASS_NAME}
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {text}
    </a>
  );
}
