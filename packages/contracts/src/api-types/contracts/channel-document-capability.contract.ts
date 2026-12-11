import { z } from 'zod';

/**
 * Limits for a document post (a PDF shown as swipeable pages). Declared only
 * by channels that publish one; the channel's media `kinds` must also list
 * `document`.
 */
export const channelDocumentCapabilitySchema = z.object({
  formats: z.array(z.string().min(1)).min(1),
  maxFileSizeBytes: z.number().int().positive(),
  maxPages: z.number().int().positive(),
});

/**
 * LinkedIn Documents API: PDF, PPT, PPTX, DOC and DOCX, up to 100 MB and 300
 * pages. Genfeed publishes PDF only.
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/documents-api
 */
export const LINKEDIN_DOCUMENT_CAPABILITY = {
  formats: ['pdf'],
  maxFileSizeBytes: 100 * 1024 * 1024,
  maxPages: 300,
} as const satisfies z.infer<typeof channelDocumentCapabilitySchema>;
