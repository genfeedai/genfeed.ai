'use client';

import { CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import Image from 'next/image';
import type { ReactNode } from 'react';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';
import type {
  OAuthClientCardProps,
  OAuthConsentLayoutProps,
} from '@/props/layout/oauth-consent-layout.props';

/**
 * The card that names who is asking for access: a mark, a label, the client
 * name and where the result goes. The MCP consent screen and the Desktop and
 * CLI sign-in screen both open with it.
 */
export function OAuthClientCard({
  detail,
  icon,
  label,
  logoSrc,
  name,
}: OAuthClientCardProps): ReactNode {
  return (
    <Card bodyClassName="flex-row items-start" variant={CardVariant.BORDERED}>
      <div
        className={
          'flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-white [color-scheme:light]' /* design-system-allow-content-color -- vendor marks are drawn for a light tile */
        }
      >
        {logoSrc ? (
          <Image
            alt=""
            className="size-5 object-contain [color-scheme:light]"
            height={20}
            src={logoSrc}
            unoptimized
            width={20}
          />
        ) : (
          icon
        )}
      </div>
      <div className="min-w-0">
        <p className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
          {label}
        </p>
        <h2 className="truncate text-base font-semibold">{name}</h2>
        <p className="truncate text-xs text-muted-foreground">{detail}</p>
      </div>
    </Card>
  );
}

/**
 * One frame for every "a client wants to connect to your account" screen, so
 * the MCP consent page and the Desktop and CLI sign-in page share a layout:
 * the compact auth card, a heading, the body and a muted footer note.
 */
export default function OAuthConsentLayout({
  children,
  description,
  footer,
  isWide = false,
  title,
}: OAuthConsentLayoutProps) {
  return (
    <AuthFormLayout
      description={description}
      isWide={isWide}
      logoSize="compact"
      title={title}
    >
      <div className="space-y-6">
        {children}
        {footer ? (
          <p className="text-center text-2xs leading-relaxed text-muted-foreground/60">
            {footer}
          </p>
        ) : null}
      </div>
    </AuthFormLayout>
  );
}

/**
 * The two columns of a consent screen: who is asking and what they get on one
 * side, the decision on the other. They stack on small screens.
 */
export function OAuthConsentColumns({
  children,
}: {
  children: ReactNode;
}): ReactNode {
  return <div className="grid gap-8 md:grid-cols-2">{children}</div>;
}

export function OAuthConsentColumn({
  children,
}: {
  children: ReactNode;
}): ReactNode {
  return <div className="space-y-6">{children}</div>;
}
