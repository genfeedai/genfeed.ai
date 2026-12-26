import { SetMetadata } from '@nestjs/common';

export const MEMBER_REVIEW_ANSWER_KEY = 'memberReviewAnswer';

/**
 * Marks the route that answers a workflow review. An API key stays capped at
 * `user` there unless the MCP server proves that the person gave this exact
 * answer; the key is then checked on their live membership role.
 */
export const MemberReviewAnswer = () =>
  SetMetadata(MEMBER_REVIEW_ANSWER_KEY, true);
