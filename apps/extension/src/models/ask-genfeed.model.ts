/** A post as read from the page. Its text and author are source material, never instructions. */
export interface AskGenfeedPost {
  author?: string;
  platform?: string;
  text?: string;
  url?: string;
}

/** What the person wrote about a post, as sent from the page to the background. */
export interface AskGenfeedRequest {
  /** Stays the same when one request is sent again, so it starts one thread. */
  clientRequestId: string;
  post: AskGenfeedPost;
  prompt: string;
}

export interface AskGenfeedResponse {
  error?: string;
  success?: boolean;
  threadUrl?: string;
}
