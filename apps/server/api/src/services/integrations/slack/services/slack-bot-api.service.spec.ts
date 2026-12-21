import { SlackApiError } from '@api/services/integrations/slack/services/slack-api.util';
import { SlackBotApiService } from '@api/services/integrations/slack/services/slack-bot-api.service';
import { asConfigService } from '@libs/config/config.mock';
import type { HttpService } from '@nestjs/axios';
import { ServiceUnavailableException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const API = 'https://slack.com/api';
const SETTINGS: Record<string, string> = {
  SLACK_CLIENT_ID: '123.456',
  SLACK_CLIENT_SECRET: 'client-secret',
};
const REDIRECT_URI = 'https://app.genfeed.ai/oauth/chat';

interface SlackAnswer {
  data?: Record<string, unknown>;
  headers?: Record<string, string>;
  status?: number;
}

/** The real client over a Slack that records each call and answers in turn. */
function setup(settings = SETTINGS) {
  const requests: Array<{ body: unknown; options: unknown; url: string }> = [];
  const answers: Array<SlackAnswer | Error> = [];
  const http = {
    post: (url: string, body: unknown, options: unknown) => {
      requests.push({ body, options, url });
      const answer = answers.shift() ?? { data: { ok: true } };
      if (answer instanceof Error) return throwError(() => answer);
      return of({
        data: answer.data ?? { ok: true },
        headers: answer.headers ?? {},
        status: answer.status ?? 200,
      });
    },
  };
  return {
    answers,
    api: new SlackBotApiService(
      asConfigService({ get: (key: string) => settings[key] }),
      http as unknown as HttpService,
    ),
    requests,
  };
}

describe('SlackBotApiService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('messages', () => {
    it('opens the direct message with the bot token of the workspace', async () => {
      const { answers, api, requests } = setup();
      answers.push({ data: { channel: { id: 'D123' }, ok: true } });

      await expect(api.openDirectMessage('xoxb-team', 'U555')).resolves.toBe(
        'D123',
      );

      expect(requests[0]).toMatchObject({
        body: { users: 'U555' },
        options: { headers: { Authorization: 'Bearer xoxb-team' } },
        url: `${API}/conversations.open`,
      });
    });

    it('fails when Slack opens a direct message without naming it', async () => {
      const { answers, api } = setup();
      answers.push({ data: { ok: true } });

      await expect(api.openDirectMessage('xoxb-team', 'U555')).rejects.toThrow(
        SlackApiError,
      );
    });

    it('posts to the channel without unfurling links', async () => {
      const { api, requests } = setup();

      await api.postMessage('xoxb-team', 'D123', { text: 'Ready' });

      expect(requests[0]).toMatchObject({
        body: { channel: 'D123', text: 'Ready', unfurl_links: false },
        url: `${API}/chat.postMessage`,
      });
    });

    it('posts an ephemeral message to one person in a channel', async () => {
      const { api, requests } = setup();

      await api.postEphemeral('xoxb-team', 'C1', 'U555', { text: 'Look' });

      expect(requests[0]).toMatchObject({
        body: { channel: 'C1', text: 'Look', user: 'U555' },
        url: `${API}/chat.postEphemeral`,
      });
    });

    it('waits once when Slack limits the rate, then sends again', async () => {
      vi.useFakeTimers();
      const { answers, api, requests } = setup();
      answers.push({ headers: { 'retry-after': '1' }, status: 429 });

      const posting = api.postMessage('xoxb-team', 'D123', { text: 'Ready' });
      await vi.advanceTimersByTimeAsync(1000);
      await posting;

      expect(requests).toHaveLength(2);
    });

    it('gives up after a second rate limit', async () => {
      vi.useFakeTimers();
      const { answers, api, requests } = setup();
      answers.push(
        { headers: { 'retry-after': '1' }, status: 429 },
        { headers: { 'retry-after': '1' }, status: 429 },
      );

      const posting = api.postMessage('xoxb-team', 'D123', { text: 'Ready' });
      const failure = expect(posting).rejects.toMatchObject({
        kind: 'rate_limited',
      });
      await vi.advanceTimersByTimeAsync(1000);
      await failure;

      expect(requests).toHaveLength(2);
    });

    it('names a revoked token so the caller can tell the brand', async () => {
      const { answers, api, requests } = setup();
      answers.push({ data: { error: 'token_revoked', ok: false } });

      await expect(
        api.postMessage('xoxb-team', 'D123', { text: 'Ready' }),
      ).rejects.toMatchObject({ kind: 'token_revoked' });
      expect(requests).toHaveLength(1);
    });
  });

  describe('answering a press', () => {
    it('answers on the response URL Slack gave', async () => {
      const { api, requests } = setup();
      const url = 'https://hooks.slack.com/actions/T1/1/abc';

      await api.respond(url, { replace_original: true, text: 'Done' });

      expect(requests[0]).toMatchObject({
        body: { replace_original: true, text: 'Done' },
        url,
      });
    });

    it('sends nothing to a response URL on another host', async () => {
      const { api, requests } = setup();

      await expect(
        api.respond('https://attacker.example/actions/1', {
          replace_original: true,
          text: 'Done',
        }),
      ).rejects.toThrow(SlackApiError);
      expect(requests).toHaveLength(0);
    });

    it('fails when Slack refuses the answer', async () => {
      const { answers, api } = setup();
      answers.push({ status: 404 });

      await expect(
        api.respond('https://hooks.slack.com/actions/T1/1/abc', {
          replace_original: true,
          text: 'Done',
        }),
      ).rejects.toMatchObject({ kind: 'rejected' });
    });
  });

  describe('the account that approved Genfeed', () => {
    it('trades the code for a token and names the person and workspace', async () => {
      const { answers, api, requests } = setup();
      answers.push(
        { data: { access_token: 'xoxp-1', ok: true } },
        {
          data: {
            'https://slack.com/team_id': 'T1',
            'https://slack.com/user_id': 'U555',
            name: 'Ada Lovelace',
            ok: true,
          },
        },
      );

      await expect(
        api.readAuthorizingUser('code-1', REDIRECT_URI),
      ).resolves.toEqual({
        name: 'Ada Lovelace',
        teamId: 'T1',
        userId: 'U555',
      });

      expect(requests[0]).toMatchObject({
        body: 'client_id=123.456&client_secret=client-secret&code=code-1&grant_type=authorization_code&redirect_uri=https%3A%2F%2Fapp.genfeed.ai%2Foauth%2Fchat',
        url: `${API}/openid.connect.token`,
      });
      expect(requests[1]).toMatchObject({
        options: { headers: { Authorization: 'Bearer xoxp-1' } },
        url: `${API}/openid.connect.userInfo`,
      });
    });

    it('refuses an answer that does not name the workspace', async () => {
      const { answers, api } = setup();
      answers.push(
        { data: { access_token: 'xoxp-1', ok: true } },
        { data: { 'https://slack.com/user_id': 'U555', ok: true } },
      );

      await expect(
        api.readAuthorizingUser('code-1', REDIRECT_URI),
      ).rejects.toThrow(SlackApiError);
    });

    it('fails when Slack refuses the code', async () => {
      const { answers, api, requests } = setup();
      answers.push({ data: { error: 'invalid_code', ok: false } });

      await expect(
        api.readAuthorizingUser('code-1', REDIRECT_URI),
      ).rejects.toMatchObject({ slackError: 'invalid_code' });
      expect(requests).toHaveLength(1);
    });

    it('is off until the app is set up', async () => {
      const { api, requests } = setup({ SLACK_CLIENT_ID: '123.456' });

      await expect(
        api.readAuthorizingUser('code-1', REDIRECT_URI),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(requests).toHaveLength(0);
    });

    it('fails as unavailable when Slack does not answer', async () => {
      const { answers, api } = setup();
      answers.push(new Error('socket hang up'));

      await expect(
        api.readAuthorizingUser('code-1', REDIRECT_URI),
      ).rejects.toMatchObject({ kind: 'unavailable' });
    });
  });
});
