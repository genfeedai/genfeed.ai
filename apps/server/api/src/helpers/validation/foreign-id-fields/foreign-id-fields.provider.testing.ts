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
  /**
   * Limits the rule to the DTO classes whose name matches. For a property such
   * as `campaignId` that names one of our rows in most DTOs and a platform's
   * campaign in a few.
   */
  onlyIn?: RegExp;
}

export const PROVIDER_ID_FIELD_RULES: readonly ProviderIdFieldRule[] = [
  {
    pattern: /^external[A-Za-z]*Ids?$/,
    reason: 'an id in the provider the record was read from',
  },
  {
    pattern: /^(stripe[A-Za-z]*Id|newPriceId)$/,
    reason: 'an id issued by Stripe',
  },
  {
    pattern: /^sessionId$/,
    reason:
      'a session key chosen by the client, the CLI, or a payment or analytics provider; it names no row of ours',
  },
  {
    pattern: /^optionIds$/,
    reason:
      'keys of the options an agent offered in an input request; they name no row',
  },
  {
    onlyIn: /^OpusPro[A-Za-z]*Dto$/,
    pattern: /^templateId$/,
    reason:
      'the id of a template in Opus Pro, not one of our workflow templates',
  },
  {
    onlyIn: /^Facebook[A-Za-z]*Dto$/,
    pattern: /^pageId$/,
    reason:
      'the id of a Facebook page; the page token the caller sends decides which pages can be reached',
  },
  {
    onlyIn: /^ReplyBotFiltersDto$/,
    pattern: /^mediaIds$/,
    reason:
      'ids of Instagram posts or reels on the provider that a comment-to-DM rule is limited to; they name no row of ours',
  },
  {
    onlyIn: /^(AdsGateway|MetaAds)[A-Za-z]*Dto$/,
    pattern: /^(campaignId|adSetId|videoId|pageId)$/,
    reason:
      'the id of a campaign, ad set, video or page on the ad platform the gateway writes to; the credential that reaches it is checked against the organization',
  },
  {
    pattern: /^(publicationId|boardId|siteId)$/,
    reason:
      'an id of a publication, board or site on a publishing platform, used with the key or token the caller sends',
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
