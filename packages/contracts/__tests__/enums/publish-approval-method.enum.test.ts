import { describe, expect, it } from 'vitest';
import {
  ActionOrigin,
  PublishApprovalMethod,
  readPublishApprovalMethod,
} from '../../src/enums';

describe('readPublishApprovalMethod', () => {
  it.each([
    [{ origin: ActionOrigin.UI }, PublishApprovalMethod.APP],
    [
      { origin: ActionOrigin.MCP, youtubeApprovalId: 'approval-1' },
      PublishApprovalMethod.CARD,
    ],
    [
      {
        isConfirmedInConversation: true,
        origin: ActionOrigin.MCP,
        youtubeApprovalId: 'approval-1',
      },
      PublishApprovalMethod.CARD,
    ],
    [
      { isMemberConfirmedInThread: true, origin: ActionOrigin.AGENT },
      PublishApprovalMethod.CARD,
    ],
    [
      { isConfirmedInConversation: true, origin: ActionOrigin.MCP },
      PublishApprovalMethod.AGENT_REPORTED,
    ],
    [{ origin: ActionOrigin.MCP }, PublishApprovalMethod.AGENT],
    [{ origin: ActionOrigin.AGENT }, PublishApprovalMethod.AGENT],
    [{ origin: ActionOrigin.WORKFLOW }, PublishApprovalMethod.WORKFLOW],
    [{ origin: ActionOrigin.API }, PublishApprovalMethod.API],
    [{ origin: ActionOrigin.CLI }, PublishApprovalMethod.API],
    [{ origin: ActionOrigin.UNKNOWN }, PublishApprovalMethod.UNKNOWN],
    [{}, PublishApprovalMethod.UNKNOWN],
    [null, PublishApprovalMethod.UNKNOWN],
    [['ui'], PublishApprovalMethod.UNKNOWN],
  ])('reads %j as %s', (provenance, expected) => {
    expect(readPublishApprovalMethod(provenance)).toBe(expected);
  });

  it('takes a card only from the surface that can prove it', () => {
    expect(
      readPublishApprovalMethod({
        isMemberConfirmedInThread: true,
        origin: ActionOrigin.API,
        youtubeApprovalId: 'approval-1',
      }),
    ).toBe(PublishApprovalMethod.API);
  });
});
