import type { Page } from '@playwright/test';

const SESSION_ID = 'agent-e2e';

/**
 * The agent's prompt bar stays disabled ("Offline") until its socket connects:
 * completes only the socket.io handshake.
 */
export async function mockAgentSocketHandshake(page: Page): Promise<void> {
  await page.addInitScript(() =>
    Object.assign(window, { __playwright_socket_fixture: true }),
  );
  await page.routeWebSocket('**/socket.io/**', (connection) => {
    connection.send(
      `0${JSON.stringify({
        maxPayload: 1000000,
        pingInterval: 25000,
        pingTimeout: 20000,
        sid: SESSION_ID,
        upgrades: [],
      })}`,
    );
    connection.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40')) {
        connection.send(`40{"sid":"${SESSION_ID}"}`);
      }
      if (message === '2') {
        connection.send('3');
      }
    });
  });
}
