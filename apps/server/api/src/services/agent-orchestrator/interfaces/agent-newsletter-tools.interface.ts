import type { NewsletterStatus } from '@genfeedai/contracts/interfaces';

/** A newsletter issue as the newsletter tools list it, without its body. */
export interface AgentNewsletterIssueSummary {
  angle: string | null;
  approvedAt: string | null;
  brandId: string | null;
  id: string;
  label: string;
  publishedAt: string | null;
  status: string;
  summary: string | null;
  topic: string | null;
  /** Identifies the version read; `send_newsletter` asks for it back. */
  updatedAt: string;
}

/** The text fields a newsletter tool may write; status is never one of them. */
export interface AgentNewsletterText {
  angle?: string;
  content?: string;
  label?: string;
  summary?: string;
  topic?: string;
}

/** The `get_newsletters` list filters read from a tool call, validated. */
export interface AgentNewsletterListFilters {
  limit: number;
  page: number;
  search?: string;
  status?: NewsletterStatus;
}

/** A reporting period read from a tool call, validated. */
export interface AgentNewsletterPeriod {
  from?: string;
  to?: string;
}
