import { readMcpLocalTurn } from '@mcp/services/mcp-local-turn.util';

describe('readMcpLocalTurn', () => {
  it('reads the thread and turn a local CLI turn sends', () => {
    expect(
      readMcpLocalTurn({
        'x-genfeed-thread-id': 'thread_1',
        'x-genfeed-turn-id': '6f1c1d1e-7a4b-4c1b-9a8a-0d8a2c1f5e11',
      }),
    ).toEqual({
      threadId: 'thread_1',
      turnId: '6f1c1d1e-7a4b-4c1b-9a8a-0d8a2c1f5e11',
    });
  });

  it.each([
    ['no headers', {}],
    ['a thread without a turn', { 'x-genfeed-thread-id': 'thread_1' }],
    ['a turn without a thread', { 'x-genfeed-turn-id': 'turn-1' }],
    [
      'an id with a path in it',
      { 'x-genfeed-thread-id': '../a', 'x-genfeed-turn-id': 'turn-1' },
    ],
    [
      'an id that is too long',
      { 'x-genfeed-thread-id': 'a'.repeat(65), 'x-genfeed-turn-id': 'turn-1' },
    ],
  ])('treats %s as an ordinary call', (_case, headers) => {
    expect(readMcpLocalTurn(headers)).toBeUndefined();
  });
});
