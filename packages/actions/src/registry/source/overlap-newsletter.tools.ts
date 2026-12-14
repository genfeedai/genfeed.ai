import { NEWSLETTER_STATUSES } from '@genfeedai/contracts/interfaces';
import type { SourceTool } from '../../interfaces/source-tool.interface';

/**
 * Newsletter issues, audience and results (#10007). Every call is bound to the
 * caller's organization and one brand. Subscriber addresses, import and export
 * stay in the app: these tools return counts only. Surface availability is
 * declared only in `curated-actions.catalog.ts`.
 */

/** At most this many issues per page, like the app's Issues list. */
export const NEWSLETTER_LIST_LIMIT = 50;

/** Length caps of the newsletter REST contract (`CreateNewsletterDto`). */
export const NEWSLETTER_LABEL_MAX_LENGTH = 200;
export const NEWSLETTER_SUMMARY_MAX_LENGTH = 500;

const BRAND_ID_PROPERTY = {
  description:
    'Brand the newsletter belongs to. Required when you can use several brands.',
  minLength: 1,
  type: 'string',
};

const NEWSLETTER_ID_PROPERTY = {
  description: 'Issue id from get_content(action=newsletters).',
  minLength: 1,
  type: 'string',
};

const FROM_PROPERTY = {
  description: 'Start of the period, ISO 8601. Defaults to 30 days before to.',
  type: 'string',
};

const TO_PROPERTY = {
  description:
    'End of the period, ISO 8601. Defaults to now. A period covers at most one year.',
  type: 'string',
};

const ISSUE_TEXT_PROPERTIES = {
  angle: {
    description: 'The take this issue has on its topic.',
    maxLength: NEWSLETTER_LABEL_MAX_LENGTH,
    type: 'string',
  },
  content: {
    description: 'Body of the issue, in Markdown.',
    type: 'string',
  },
  label: {
    description: 'Title of the issue, which is also the email subject.',
    maxLength: NEWSLETTER_LABEL_MAX_LENGTH,
    minLength: 1,
    type: 'string',
  },
  summary: {
    description: 'Short summary of the issue.',
    maxLength: NEWSLETTER_SUMMARY_MAX_LENGTH,
    type: 'string',
  },
  topic: {
    description: 'Main topic of the issue.',
    maxLength: NEWSLETTER_LABEL_MAX_LENGTH,
    minLength: 1,
    type: 'string',
  },
};

export const OVERLAP_NEWSLETTER_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description: `Read a brand's newsletter issues. With newsletterId, returns that issue with its Markdown content. Without it, lists issues, at most ${NEWSLETTER_LIST_LIMIT} per page, without content. Each issue has its id, label, status and updatedAt.`,
    name: 'get_newsletters',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        limit: {
          description: 'Issues per page (default: 20).',
          maximum: NEWSLETTER_LIST_LIMIT,
          minimum: 1,
          type: 'integer',
        },
        newsletterId: NEWSLETTER_ID_PROPERTY,
        page: {
          description: 'Page number (default: 1).',
          minimum: 1,
          type: 'integer',
        },
        search: {
          description: 'Text to find in the label, topic or content.',
          type: 'string',
        },
        status: {
          description: 'Only issues in this status.',
          enum: [...NEWSLETTER_STATUSES],
          type: 'string',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      "Read a brand's newsletter audience: subscriber counts by status now, and subscribed, unsubscribed and net growth per day over a period. Counts only, never addresses; import and export subscribers in the app.",
    name: 'get_newsletter_subscribers',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        from: FROM_PROPERTY,
        to: TO_PROPERTY,
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Read how sent newsletter issues performed: recipients, deliveries, opens, clicks, bounces, complaints, unsubscribes and the most clicked links. With newsletterId, reports that one issue and ignores the period; without it, reports every issue sent in the period with totals. Opens are an estimate, because mail apps preload images.',
    name: 'get_newsletter_results',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        from: FROM_PROPERTY,
        newsletterId: NEWSLETTER_ID_PROPERTY,
        to: TO_PROPERTY,
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      "Save a newsletter issue you wrote as a draft on the brand's Issues page. Never approves, schedules or emails it.",
    name: 'create_newsletter_draft',
    parameters: {
      properties: { ...ISSUE_TEXT_PROPERTIES, brandId: BRAND_ID_PROPERTY },
      required: ['label', 'topic'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Edit a newsletter issue that is still a draft or ready for review. Only the fields you pass change. Approved and sent issues are refused. Never approves, schedules or emails it.',
    name: 'update_newsletter_draft',
    parameters: {
      properties: {
        ...ISSUE_TEXT_PROPERTIES,
        brandId: BRAND_ID_PROPERTY,
        newsletterId: NEWSLETTER_ID_PROPERTY,
      },
      required: ['newsletterId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      "Email a newsletter issue to every active subscriber of the brand, now or at scheduledFor. Waits for a person to approve it in Genfeed; nothing is approved, published or emailed before that. Read the issue first and pass its label as title and its updatedAt: if the issue changes while the request waits, the send is refused. An issue is sent once, and can't be unsent.",
    name: 'send_newsletter',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        expectedUpdatedAt: {
          description:
            'updatedAt of the issue as you read it with get_content(action=newsletters).',
          minLength: 1,
          type: 'string',
        },
        newsletterId: NEWSLETTER_ID_PROPERTY,
        scheduledFor: {
          description:
            'When to send, ISO 8601 with a time zone. Omit to send as soon as it is approved.',
          type: 'string',
        },
        title: {
          description:
            'Current label of the issue, shown to the person who approves the send.',
          maxLength: NEWSLETTER_LABEL_MAX_LENGTH,
          minLength: 1,
          type: 'string',
        },
      },
      required: ['newsletterId', 'title', 'expectedUpdatedAt'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
