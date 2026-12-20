import { isObjectLike } from '@genfeedai/utils/data/extract.util';
import type {
  AskGenfeedPost,
  AskGenfeedRequest,
} from '~models/ask-genfeed.model';
import { askGenfeed } from '~services/ask-genfeed.service';
import { logger } from '~utils/logger.util';

type SendResponse = (response?: Record<string, unknown>) => void;

const MAX_REQUEST_ID_LENGTH = 128;
const MAX_PROMPT_LENGTH = 4_000;
const MAX_POST_TEXT_LENGTH = 4_000;
const MAX_POST_FIELD_LENGTH = 2_048;

function readText(value: unknown, maxLength: number): string | undefined {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, maxLength)
    : undefined;
}

function readPost(value: unknown): AskGenfeedPost | null {
  if (!isObjectLike(value)) return null;
  const post: AskGenfeedPost = {
    author: readText(value.author, MAX_POST_FIELD_LENGTH),
    platform: readText(value.platform, MAX_POST_FIELD_LENGTH),
    text: readText(value.text, MAX_POST_TEXT_LENGTH),
    url: readText(value.url, MAX_POST_FIELD_LENGTH),
  };
  return post.text || post.url ? post : null;
}

function readRequest(
  request: Record<string, unknown>,
): AskGenfeedRequest | null {
  const clientRequestId = readText(
    request.clientRequestId,
    MAX_REQUEST_ID_LENGTH,
  );
  const prompt = readText(request.prompt, MAX_PROMPT_LENGTH);
  const post = readPost(request.post);
  return clientRequestId && prompt && post
    ? { clientRequestId, post, prompt }
    : null;
}

/** A person wrote a request about a post on the page and pressed Send. */
export function handleAskGenfeedMessage(
  request: object,
  sendResponse: SendResponse,
): void {
  const ask = readRequest({ ...request });
  if (!ask) {
    sendResponse({ error: 'Write what you want first.', success: false });
    return;
  }
  void askGenfeed(ask)
    .then((threadUrl) => sendResponse({ success: true, threadUrl }))
    .catch((error: unknown) => {
      logger.error('Ask Genfeed failed', error);
      sendResponse({
        error:
          error instanceof Error && error.message
            ? error.message
            : 'Could not start this in Genfeed. Try again.',
        success: false,
      });
    });
}
