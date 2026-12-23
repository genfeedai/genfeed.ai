import type {
  AlertEmailAccount,
  AlertEmailEvent,
  AlertEmailNotificationPayload,
} from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import { formatPlatformLabel } from '@genfeedai/contracts';
import { buildSystemEmailHtml } from '@helpers/email/system-email.helper';
import { buildSocialAccountAlertEmailBody } from '@helpers/email/system-email-templates.helper';

const ALERT_EMAIL_HEADLINES: Record<AlertEmailEvent, string> = {
  channel_disconnected: 'Channel disconnected',
  manual_post_needed: 'Post this by hand',
  post_failed: 'Post failed',
  publish_unverified: 'Check this post before reposting',
};

export function readAlertEmailPayload(
  value: unknown,
): AlertEmailNotificationPayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (
    payload.kind !== 'alert_email' ||
    payload.version !== 1 ||
    typeof payload.label !== 'string' ||
    typeof payload.summary !== 'string' ||
    typeof payload.event !== 'string' ||
    !Object.hasOwn(ALERT_EMAIL_HEADLINES, payload.event)
  ) {
    return null;
  }
  return {
    event: payload.event as AlertEmailEvent,
    kind: 'alert_email',
    label: payload.label.slice(0, 300),
    summary: payload.summary.slice(0, 1000),
    version: 1,
    ...(typeof payload.credentialId === 'string' && payload.credentialId
      ? { credentialId: payload.credentialId }
      : {}),
  };
}

/** The email for a failed post, an unconfirmed one, a post to make by hand or a lost channel. */
export function buildAlertEmail(
  payload: AlertEmailNotificationPayload,
  account: AlertEmailAccount | null,
  reconnectHref: string | null,
): { html: string; subject: string; text: string } {
  const isDisconnected = payload.event === 'channel_disconnected';
  const platformLabel = formatPlatformLabel(account?.platform);
  const headline =
    isDisconnected && platformLabel
      ? `${platformLabel} account disconnected`
      : ALERT_EMAIL_HEADLINES[payload.event];
  const subject = `${headline}: ${payload.label}`;
  const href = isDisconnected ? reconnectHref : null;
  return {
    html: buildSystemEmailHtml({
      action: href
        ? { label: `Reconnect ${platformLabel ?? 'account'}`, url: href }
        : undefined,
      bodyHtml: buildSocialAccountAlertEmailBody({
        account:
          account && platformLabel
            ? {
                avatarUrl: account.avatarUrl,
                handle: account.handle,
                name: account.name ?? account.handle ?? platformLabel,
                platform: account.platform,
                platformLabel,
              }
            : null,
        // Without the account its name would be missing from the message.
        postText: isDisconnected && account ? undefined : payload.label,
        summary: payload.summary,
      }),
      preheader: payload.summary,
      title: headline,
    }),
    subject,
    text: [subject, payload.summary, href].filter(Boolean).join('\n'),
  };
}
