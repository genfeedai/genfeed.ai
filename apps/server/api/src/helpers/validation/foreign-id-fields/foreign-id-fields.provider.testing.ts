/**
 * Write-DTO fields named `...Id` that hold an id of another system, or a key the
 * caller makes up, and never name one of our rows. A string is the right type
 * for them, so they are not baselined as an unreviewed `@IsString()`. A rule
 * matches the property name. Keep the list short: a field that names a row of
 * ours (`brandId`, `userId`, `groupId`, `voiceId`) must be `@IsEntityId()`.
 */
export interface ProviderIdFieldRule {
  pattern: RegExp;
  reason: string;
}

export const PROVIDER_ID_FIELD_RULES: readonly ProviderIdFieldRule[] = [
  {
    pattern: /^external[A-Za-z]*Id$/,
    reason: 'an id in the provider the record was read from',
  },
  {
    pattern: /^(stripe[A-Za-z]*Id|newPriceId)$/,
    reason: 'an id issued by Stripe',
  },
  {
    pattern: /^(clientRequestId|requestId|parentCorrelationId)$/,
    reason: 'an idempotency or correlation key chosen by the caller',
  },
  {
    pattern: /^(providerJobId|gaClientId)$/,
    reason: 'an id issued by a provider or by the analytics client',
  },
  {
    pattern:
      /^(chatId|channelId|liveChatId|discordChannelId|[A-Za-z]*TelegramChatId|remoteUserId|senderId|recipientId|commentId|commentAuthorId|targetTweetId|quoteTweetId|sourceTweetId|adAccountId|adId|loginCustomerId|customerId|pageIds|locationIds)$/,
    reason: 'an id on a social, chat or ads network',
  },
];
