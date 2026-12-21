import { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import { asConfigService } from '@libs/config/config.mock';
import type { HttpService } from '@nestjs/axios';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The client reads real Axios errors; the fake HTTP client sends nothing.
vi.unmock('axios');

const API = 'https://discord.com/api/v10';
const SETTINGS: Record<string, string> = {
  DISCORD_BOT_TOKEN: 'bot-token',
  DISCORD_CLIENT_ID: '1100',
  DISCORD_CLIENT_SECRET: 'client-secret',
};

function refused(status: number): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('refused', undefined, config, undefined, {
    config,
    data: {},
    headers: {},
    status,
    statusText: '',
  });
}

function setup(settings = SETTINGS) {
  const requests: Array<{ body?: unknown; options: unknown; url: string }> = [];
  const refusals: AxiosError[] = [];
  const answer = (url: string) => {
    const refusal = refusals.shift();
    if (refusal) return throwError(() => refusal);
    if (url.endsWith('/oauth2/token')) {
      return of({ data: { access_token: 'access-1' } });
    }
    if (url.endsWith('/users/@me/channels'))
      return of({ data: { id: 'dm-9' } });
    if (url.endsWith('/users/@me')) {
      return of({ data: { global_name: null, id: '555', username: 'ada.l' } });
    }
    return of({ data: {} });
  };
  const http = {
    get: (url: string, options: unknown) => {
      requests.push({ options, url });
      return answer(url);
    },
    post: (url: string, body: unknown, options: unknown) => {
      requests.push({ body, options, url });
      return answer(url);
    },
  };
  return {
    api: new DiscordBotApiService(
      asConfigService({ get: (key: string) => settings[key] }),
      http as unknown as HttpService,
    ),
    refusals,
    requests,
  };
}

describe('DiscordBotApiService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('names the account that approved Genfeed', async () => {
    const { api, requests } = setup();

    await expect(
      api.readAuthorizingUser('code-1', 'https://app.genfeed.ai/oauth/chat'),
    ).resolves.toEqual({ id: '555', username: 'ada.l' });

    expect(requests[0]).toEqual({
      body: 'code=code-1&grant_type=authorization_code&redirect_uri=https%3A%2F%2Fapp.genfeed.ai%2Foauth%2Fchat',
      options: {
        auth: { password: 'client-secret', username: '1100' },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
      url: `${API}/oauth2/token`,
    });
    expect(requests[1]).toEqual({
      options: { headers: { Authorization: 'Bearer access-1' } },
      url: `${API}/users/@me`,
    });
  });

  it('refuses to sign in until Discord is set up', async () => {
    const { api, requests } = setup({ DISCORD_CLIENT_ID: '1100' });

    await expect(
      api.readAuthorizingUser('code-1', 'https://app.genfeed.ai/oauth/chat'),
    ).rejects.toMatchObject({ status: 503 });
    expect(requests).toEqual([]);
  });

  it('tries once more when Discord asks to slow down', async () => {
    vi.useFakeTimers();
    const { api, refusals, requests } = setup();
    refusals.push(refused(429));

    const sending = api.sendFollowup('1100', 'token-1', { content: 'Hi' });
    await vi.runAllTimersAsync();
    await sending;

    expect(requests.map(({ url }) => url)).toEqual([
      `${API}/webhooks/1100/token-1`,
      `${API}/webhooks/1100/token-1`,
    ]);
  });

  it('does not send again when Discord refuses the message', async () => {
    const { api, refusals, requests } = setup();
    refusals.push(refused(400));

    await expect(
      api.sendFollowup('1100', 'token-1', { content: 'Hi' }),
    ).rejects.toBeInstanceOf(AxiosError);
    expect(requests).toHaveLength(1);
  });

  it('writes direct messages as the app’s bot', async () => {
    const { api, requests } = setup();

    await api.sendDirectMessage('555', { content: 'Hi' });

    expect(requests.map(({ options, url }) => [url, options])).toEqual([
      [
        `${API}/users/@me/channels`,
        { headers: { Authorization: 'Bot bot-token' } },
      ],
      [
        `${API}/channels/dm-9/messages`,
        { headers: { Authorization: 'Bot bot-token' } },
      ],
    ]);
  });
});
