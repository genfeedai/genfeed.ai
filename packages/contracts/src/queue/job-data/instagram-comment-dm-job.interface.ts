/**
 * A comment whose private reply a rule's cooldown or reply limit held back.
 * Only the comment itself is carried: the rule, its template and the account
 * are read again, inside `organizationId`, when the job runs.
 */
export interface InstagramCommentDmJobData {
  brandId: string;
  comment: {
    accountId: string;
    commentId: string;
    fromId: string;
    fromUsername?: string;
    mediaId: string;
    /** When Instagram reported the comment (ISO 8601), never before it was written. */
    notifiedAt: string;
    text: string;
  };
  credentialId: string;
  organizationId: string;
  ruleId: string;
  /** Owner of the connected account, recorded on the bot's activity. */
  userId: string;
}
