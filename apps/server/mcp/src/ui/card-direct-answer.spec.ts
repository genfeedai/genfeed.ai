import { answerDirectly } from '@mcp/ui/card-direct-answer';

const ticket = {
  capability: 'cap.sig',
  url: 'https://mcp.example.test/card/approval',
};

function replying(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe('answerDirectly', () => {
  it('posts the answer with the capability as a simple text request', async () => {
    const send = replying(200, { content: [] });

    await expect(
      answerDirectly(ticket, { decision: 'approve' }, send),
    ).resolves.toEqual({ content: [] });
    expect(send).toHaveBeenCalledWith(
      ticket.url,
      expect.objectContaining({
        body: JSON.stringify({ decision: 'approve', capability: 'cap.sig' }),
        headers: { 'Content-Type': 'text/plain' },
        method: 'POST',
      }),
    );
  });

  it('returns a refusal the server ran, so the card shows it', async () => {
    const refusal = {
      isError: true,
      structuredContent: { code: 'approval_stale' },
    };

    await expect(
      answerDirectly(ticket, { decision: 'approve' }, replying(200, refusal)),
    ).resolves.toEqual(refusal);
  });

  it('leaves the answer to the host without a ticket', async () => {
    const send = replying(200, {});

    await expect(answerDirectly(undefined, {}, send)).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it('leaves the answer to the host when the ticket is turned away', async () => {
    await expect(
      answerDirectly(
        ticket,
        {},
        replying(401, { error: 'card_answer_refused' }),
      ),
    ).resolves.toBeUndefined();
  });

  it('leaves the answer to the host when the server cannot be reached', async () => {
    const send = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(answerDirectly(ticket, {}, send)).resolves.toBeUndefined();
  });

  it('never answers twice when the server ran out of time', async () => {
    const send = vi.fn(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });

    await expect(answerDirectly(ticket, {}, send)).rejects.toThrow('timed out');
  });
});
