import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  BillingEventKind,
  IBillingEventNotificationPayload,
  IDiscordEmbed,
  IOperatorCardInput,
} from '@genfeedai/contracts/interfaces';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type WebhookMessageCreateOptions,
} from 'discord.js';

// Discord rejects the whole message when one part passes its limit.
const MESSAGE_LIMIT = 6000;
const TITLE_LIMIT = 256;
const SUMMARY_LIMIT = 4096;
const SUMMARY_WITH_PROMPT_LIMIT = 1500;
const FIELD_NAME_LIMIT = 256;
const FIELD_VALUE_LIMIT = 1024;
const MAX_FIELDS = 25;
const MESSAGE_MARGIN = 400;
const CODE_FENCE = '```';

function fit(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 3)}...` : value;
}

/** The prompt in a Discord fenced code block, cut to fit `limit` characters in all. */
export function promptCodeBlock(prompt: string, limit: number): string {
  const safe = prompt.replaceAll(CODE_FENCE, "'''").trim();
  const room = Math.max(limit - CODE_FENCE.length * 2 - 2, 0);
  const body =
    safe.length > room ? `${safe.slice(0, Math.max(room - 3, 0))}...` : safe;
  return `${CODE_FENCE}\n${body}\n${CODE_FENCE}`;
}

/**
 * Remaining character budget for a fenced prompt code block inside an operator
 * card without passing Discord's 6,000-character embed total or 4,096-character
 * description cap.
 */
export function promptCodeBlockRoom(
  input: Pick<IOperatorCardInput, 'fields' | 'footer' | 'summary' | 'title'>,
): number {
  const summary = input.summary
    ? fit(input.summary, SUMMARY_WITH_PROMPT_LIMIT)
    : '';
  const fieldLength = (input.fields ?? []).reduce(
    (total, field) => total + field.name.length + field.value.length,
    0,
  );
  const used =
    Math.min(input.title.length, TITLE_LIMIT) +
    summary.length +
    (input.footer?.length ?? 0) +
    fieldLength +
    MESSAGE_MARGIN;
  const separator = summary ? 1 : 0;
  return Math.max(
    Math.min(MESSAGE_LIMIT - used, SUMMARY_LIMIT - summary.length - separator),
    0,
  );
}

/**
 * Builds an operator Discord card: a title, one summary line, an optional
 * copyable agent prompt code block, labelled fields and one link button. Every
 * card the notifications service posts goes through here so they all share the
 * same structure.
 */
export function buildOperatorCard(
  input: IOperatorCardInput,
): Pick<WebhookMessageCreateOptions, 'components' | 'embeds'> {
  const embed: IDiscordEmbed = {
    color: input.color,
    timestamp: new Date().toISOString(),
    title: fit(input.title, TITLE_LIMIT),
  };
  const fields = (input.fields ?? [])
    .filter((field) => field.value.trim().length > 0)
    .slice(0, MAX_FIELDS)
    .map((field) => ({
      inline: field.inline ?? true,
      name: fit(field.name, FIELD_NAME_LIMIT),
      value: fit(field.value, FIELD_VALUE_LIMIT),
    }));
  const trimmedPrompt = input.prompt?.trim();
  if (trimmedPrompt) {
    const summary = input.summary
      ? fit(input.summary, SUMMARY_WITH_PROMPT_LIMIT)
      : '';
    const room = promptCodeBlockRoom({
      fields,
      footer: input.footer,
      summary,
      title: input.title,
    });
    const block = promptCodeBlock(trimmedPrompt, room);
    embed.description = fit(
      summary ? `${summary}\n${block}` : block,
      SUMMARY_LIMIT,
    );
  } else if (input.summary) {
    embed.description = fit(input.summary, SUMMARY_LIMIT);
  }
  if (fields.length > 0) embed.fields = fields;
  if (input.action) embed.url = input.action.url;
  if (input.footer) embed.footer = { text: input.footer };
  if (input.thumbnailUrl) embed.thumbnail = { url: input.thumbnailUrl };
  if (input.imageUrl) embed.image = { url: input.imageUrl };

  if (!input.action) return { embeds: [embed] };
  return {
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setLabel(input.action.label)
          .setStyle(ButtonStyle.Link)
          .setURL(input.action.url),
      ),
    ],
    embeds: [embed],
  };
}

/** Credits are fractional internally; the cards show at most two decimals. */
export function formatCredits(value: number): string {
  // A positive balance that rounds to 0 would read as depleted.
  if (Number.isFinite(value) && value > 0 && value < 0.005) return '<0.01';
  return Number.isFinite(value)
    ? value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : String(value);
}

/** The admin user detail page, or null when the app origin is not configured. */
export function adminUserUrl(
  appUrl: string | undefined,
  userId: string,
): string | null {
  return appUrl
    ? `${appUrl}${APP_ROUTES.ADMIN.CUSTOMERS.USERS}/${encodeURIComponent(userId)}`
    : null;
}

/** The admin brand detail page, or null when the app origin is not configured. */
export function adminBrandUrl(
  appUrl: string | undefined,
  brandId: string,
): string | null {
  return appUrl
    ? `${appUrl}${APP_ROUTES.ADMIN.CUSTOMERS.BRANDS}/${encodeURIComponent(brandId)}`
    : null;
}

/** The admin organization detail page, or null when the app origin is not configured. */
export function adminOrganizationUrl(
  appUrl: string | undefined,
  organizationId: string,
): string | null {
  return appUrl
    ? `${appUrl}${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${encodeURIComponent(organizationId)}`
    : null;
}

interface IBillingEventCopy {
  color: number;
  summary: string;
  title: string;
}

const BILLING_EVENT_COLORS: Record<BillingEventKind, number> = {
  dispute: 0xff0000,
  payment_failed: 0xff0000,
  refund: 0xffa500,
  subscription_canceled: 0xffa500,
  subscription_created: 0x2ecc71,
};

const BILLING_EVENT_TITLES: Record<BillingEventKind, string> = {
  dispute: 'Dispute Opened',
  payment_failed: 'Payment Failed',
  refund: 'Refund Issued',
  subscription_canceled: 'Subscription Canceled',
  subscription_created: 'New Subscription',
};

/** The title, colour and one-line summary of a subscription or payment card. */
export function describeBillingEvent(
  event: IBillingEventNotificationPayload,
  names: { amount: string; organization: string },
): IBillingEventCopy {
  const { amount, organization } = names;
  const plan = event.planLabel ? ` to ${event.planLabel}` : '';
  const summaries: Record<BillingEventKind, string> = {
    dispute: amount
      ? `${organization} disputed a ${amount} payment.`
      : `${organization} disputed a payment.`,
    payment_failed: amount
      ? `A ${amount} payment from ${organization} failed.`
      : `A payment from ${organization} failed.`,
    refund: amount
      ? `${amount} was refunded to ${organization}.`
      : `A payment was refunded to ${organization}.`,
    subscription_canceled: `${organization} canceled their subscription${event.planLabel ? ` (${event.planLabel})` : ''}.`,
    subscription_created: `${organization} subscribed${plan}.`,
  };
  return {
    color: BILLING_EVENT_COLORS[event.kind],
    summary: summaries[event.kind],
    title: BILLING_EVENT_TITLES[event.kind],
  };
}
