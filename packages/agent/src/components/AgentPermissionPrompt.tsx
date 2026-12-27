'use client';

import { CardPadding, CardVariant } from '@genfeedai/contracts';
import type { DesktopCliAgentPermissionOutcome } from '@genfeedai/contracts/desktop';
import { DESKTOP_BROWSER_PERMISSION_KIND } from '@genfeedai/contracts/desktop';
import Card from '@ui/card/Card';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import { CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';

const RECEIPT_KEYS = {
  'allowed-once': 'allowedOnce',
  'allowed-workspace': 'allowedInWorkspace',
  cancelled: 'notAllowed',
  denied: 'declined',
  expired: 'expired',
} as const satisfies Record<DesktopCliAgentPermissionOutcome, string>;

interface PermissionText {
  command: string | null;
  requestId: string;
  title: string;
}

/** What became of a permission request. */
export function AgentPermissionReceipt({
  command,
  requestId,
  resolution,
  title,
}: PermissionText & {
  resolution: DesktopCliAgentPermissionOutcome;
}): ReactElement {
  const translate = useTranslations('agent.acpPermission');
  const isAllowed =
    resolution === 'allowed-once' || resolution === 'allowed-workspace';
  return (
    <Card
      bodyClassName="flex-row items-center justify-between"
      data-testid={`acp-permission-resolved-${requestId}`}
      padding={CardPadding.SM}
      variant={CardVariant.INSET}
    >
      <div className="flex min-w-0 items-center gap-2 text-xs">
        {isAllowed ? (
          <CheckCircle2 className="size-4 shrink-0 text-success" />
        ) : resolution === 'expired' ? (
          <Clock className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <XCircle className="size-4 shrink-0 text-destructive" />
        )}
        <span className="truncate font-medium text-foreground">
          {translate(RECEIPT_KEYS[resolution], { title })}
        </span>
      </div>
      {command ? (
        <code className="max-w-[260px] truncate rounded bg-card px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
          {command}
        </code>
      ) : null}
    </Card>
  );
}

/** A local agent's question. The buttons that answer it are the children. */
export function AgentPermissionPrompt({
  children,
  command,
  error,
  kind,
  note,
  requestId,
  title,
}: PermissionText & {
  children: ReactNode;
  error: string | null;
  kind: string;
  note?: string;
}): ReactElement {
  const translate = useTranslations('agent.acpPermission');
  return (
    <Alert
      data-testid={`acp-permission-card-${requestId}`}
      icon={<ShieldAlert className="size-4 shrink-0" />}
      size="sm"
      variant="warning"
    >
      <AlertTitle className="flex items-center justify-between gap-2 text-xs text-foreground">
        <span>
          {translate(
            kind === DESKTOP_BROWSER_PERMISSION_KIND ? 'browserTitle' : 'title',
          )}
        </span>
        <Badge isMono size="sm" variant="outline">
          {kind}
        </Badge>
      </AlertTitle>

      <AlertDescription className="space-y-2 text-xs">
        <p>{title}</p>
        {command ? (
          <pre className="max-h-48 overflow-auto rounded-md border border-border bg-card px-2.5 py-1.5 font-mono text-2xs text-foreground">
            {command}
          </pre>
        ) : null}
        {note ? <p>{note}</p> : null}
        {error ? (
          <InlineMessage size="xs" tone="error">
            {error}
          </InlineMessage>
        ) : null}
      </AlertDescription>

      <AlertActions>{children}</AlertActions>
    </Alert>
  );
}
