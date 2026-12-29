vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: (value: string) => value.replace(/^encrypted:/, ''),
  },
}));

import { SlackChatTransport } from '@api/services/bot-gateway/chat/slack-chat.transport';
import type { CacheService } from '@api/services/cache/cache.service';
import { SlackBotApiService } from '@api/services/integrations/slack/services/slack-bot-api.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

const API = 'https://slack.com/api';
const RESPONSE_URL = 'https://hooks.slack.com/actions/T1/1/abc';

function event(fields: Record<string, unknown>, envelope = {}) {
  return {
    authorizations: [{ is_bot: true, user_id: 'UBOT' }],
    event: {
      channel: 'D123',
      channel_type: 'im',
      text: 'Hello',
      ts: '1.1',
      type: 'message',
      user: 'U555',
      ...fields,
    },
    event_id: 'Ev1',
    team_id: 'T1',
    type: 'event_callback',
    ...envelope,
  };
}

function press(fields: Record<string, unknown> = {}) {
  return {
    actions: [{ action_id: 'genfeed-0', value: 'post-abc:1' }],
    message: {
      blocks: [
        { text: { text: 'Draft', type: 'mrkdwn' }, type: 'section' },
        { elements: [], type: 'actions' },
      ],
      text: 'Draft',
    },
    response_url: RESPONSE_URL,
    team: { id: 'T1' },
    trigger_id: 'trigger-1',
    type: 'block_actions',
    user: { id: 'U555', team_id: 'T1' },
    ...fields,
  };
}

type Installation = { organizationId: string; teamId: string; token: string };

/**
 * The real transport and API client, over a Slack that only records.
 * Installations are listed most recently updated first; links map a chat
 * identity to the organization it is linked to.
 */
function setup(
  installations: Installation[] = [
    { organizationId: 'org-1', teamId: 'T1', token: 'xoxb-t1' },
  ],
  links: Record<string, string> = {},
) {
  const requests: Array<{ body: unknown; token?: string; url: string }> = [];
  const http = {
    post: (
      url: string,
      body: unknown,
      options: { headers?: Record<string, string> },
    ) => {
      requests.push({
        body,
        token: options.headers?.Authorization?.replace('Bearer ', ''),
        url,
      });
      return of({
        data: url.endsWith('/conversations.open')
          ? { channel: { id: 'D123' }, ok: true }
          : { ok: true },
        headers: {},
        status: 200,
      });
    },
  };
  const cache = new Map<string, unknown>();
  const cacheService = {
    get: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      cache.set(key, value);
    },
  };
  const findFirst = vi.fn(
    async ({
      where,
    }: {
      where: { externalId: string; organizationId?: string };
    }) => {
      const installation = installations.find(
        ({ organizationId, teamId }) =>
          teamId === where.externalId &&
          (where.organizationId === undefined ||
            organizationId === where.organizationId),
      );
      return installation
        ? { accessToken: `encrypted:${installation.token}` }
        : null;
    },
  );
  const findLink = async ({ where }: { where: { remoteUserId: string } }) => {
    const organizationId = links[where.remoteUserId];
    return organizationId ? { organizationId } : null;
  };
  const transport = new SlackChatTransport(
    new SlackBotApiService(
      asConfigService({ get: () => undefined }),
      http as unknown as HttpService,
    ),
    cacheService as unknown as CacheService,
    asPrismaService({
      botAccountLink: { findFirst: findLink },
      credential: { findFirst },
    }),
    createMockLogger(),
  );
  return { findFirst, requests, transport };
}

describe('SlackChatTransport', () => {
  describe('reading', () => {
    it('reads a direct message as the person in their workspace', () => {
      const { transport } = setup();

      expect(
        transport.readMessage(
          event({ text: 'Make a post &amp; <https://genfeed.ai|a link>' }),
        ),
      ).toEqual({
        messageId: 'Ev1',
        platform: 'slack',
        remoteUserId: 'T1:U555',
        text: 'Make a post & https://genfeed.ai',
      });
    });

    it('reads a mention in a channel without the app’s own name', () => {
      const { transport } = setup();
      const mention = event({
        channel: 'C9',
        channel_type: 'channel',
        text: '<@UBOT> write about <#C1|launch> for <@U777|grace>',
        type: 'app_mention',
      });

      expect(transport.readMessage(mention)).toMatchObject({
        remoteUserId: 'T1:U555',
        text: 'write about #launch for @grace',
      });
      expect(transport.readMention(mention)).toEqual({
        channel: 'C9',
        remoteUserId: 'T1:U555',
      });
    });

    it('reads nothing from the app, an edit, a channel message or a guest', () => {
      const { transport } = setup();

      for (const ignored of [
        event({ bot_id: 'B1' }),
        event({ subtype: 'message_changed' }),
        event({ channel_type: 'channel' }),
        event({ user_team: 'T2' }),
        event({}, { type: 'url_verification' }),
        event({}, { event_id: undefined }),
        // The same mention also comes as message.im in the app's own DM.
        event({ channel: 'D123', type: 'app_mention' }),
      ]) {
        expect(transport.readMessage(ignored)).toBeNull();
      }
      expect(transport.readMention(event({}))).toBeNull();
    });

    it('reads a press of a button that comes back to the app', () => {
      const { transport } = setup();

      expect(transport.readPress(press())).toEqual({
        data: 'post-abc:1',
        platform: 'slack',
        pressId: 'trigger-1',
        remoteUserId: 'T1:U555',
      });
      expect(
        transport.readPress(
          press({ actions: [{ action_id: 'genfeed-link' }] }),
        ),
      ).toBeNull();
      expect(transport.readPress(event({}))).toBeNull();
    });
  });

  describe('answering', () => {
    it('writes in the person’s direct message with the token of their workspace', async () => {
      const { findFirst, requests, transport } = setup([
        { organizationId: 'org-1', teamId: 'T1', token: 'xoxb-t1' },
        { organizationId: 'org-2', teamId: 'T2', token: 'xoxb-t2' },
      ]);

      await transport.sendText('T2:U555', 'Ready <now> & then', {
        buttons: [{ data: 'post-abc:1', label: 'Publish' }],
        link: { label: 'Open', url: 'https://app.genfeed.ai/posts/1' },
      });

      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            externalId: 'T2',
            isConnected: true,
            isDeleted: false,
            platform: 'SLACK',
          }),
        }),
      );
      expect(requests.map(({ token, url }) => [token, url])).toEqual([
        ['xoxb-t2', `${API}/conversations.open`],
        ['xoxb-t2', `${API}/chat.postMessage`],
      ]);
      expect(requests[0].body).toEqual({ users: 'U555' });
      expect(requests[1].body).toEqual({
        blocks: [
          {
            text: { text: 'Ready &lt;now&gt; &amp; then', type: 'mrkdwn' },
            type: 'section',
          },
          {
            elements: [
              {
                action_id: 'genfeed-0',
                text: { text: 'Publish', type: 'plain_text' },
                type: 'button',
                value: 'post-abc:1',
              },
              {
                action_id: 'genfeed-link',
                text: { text: 'Open', type: 'plain_text' },
                type: 'button',
                url: 'https://app.genfeed.ai/posts/1',
              },
            ],
            type: 'actions',
          },
        ],
        channel: 'D123',
        text: 'Ready &lt;now&gt; &amp; then',
        unfurl_links: false,
      });
    });

    it('answers a linked person through their own organization when several share the workspace', async () => {
      const { requests, transport } = setup(
        [
          { organizationId: 'org-b', teamId: 'T1', token: 'xoxb-org-b' },
          { organizationId: 'org-a', teamId: 'T1', token: 'xoxb-org-a' },
        ],
        { 'T1:U555': 'org-a', 'T1:U777': 'org-b' },
      );

      await transport.sendText('T1:U555', 'For A');
      await transport.sendText('T1:U777', 'For B');

      expect(
        requests
          .filter(({ url }) => url.endsWith('/chat.postMessage'))
          .map(({ body, token }) => [token, (body as { text: string }).text]),
      ).toEqual([
        ['xoxb-org-a', 'For A'],
        ['xoxb-org-b', 'For B'],
      ]);
    });

    it('never answers a linked person through another organization in the workspace', async () => {
      const { requests, transport } = setup(
        [{ organizationId: 'org-b', teamId: 'T1', token: 'xoxb-org-b' }],
        { 'T1:U555': 'org-a' },
      );

      await expect(transport.sendText('T1:U555', 'Ready')).rejects.toThrow(
        'reconnect Slack',
      );
      expect(requests).toHaveLength(0);
    });

    it('splits a long answer and puts the buttons on the last part only', async () => {
      const { requests, transport } = setup();

      await transport.sendText('T1:U555', 'a'.repeat(4000), {
        buttons: [{ data: 'post-abc:1', label: 'b'.repeat(100) }],
      });

      const posts = requests
        .filter(({ url }) => url.endsWith('/chat.postMessage'))
        .map(({ body }) => body) as Array<{
        blocks: Array<{ elements?: Array<{ text: { text: string } }> }>;
      }>;
      expect(posts).toHaveLength(2);
      expect(posts[0].blocks).toHaveLength(1);
      expect(posts[1].blocks[1].elements?.[0].text.text).toHaveLength(75);
    });

    it('opens the direct message once', async () => {
      const { requests, transport } = setup();

      await transport.sendText('T1:U555', 'One');
      await transport.sendText('T1:U555', 'Two');

      expect(
        requests.filter(({ url }) => url.endsWith('/conversations.open')),
      ).toHaveLength(1);
    });

    it('fails when no brand installed the app in the workspace', async () => {
      const { requests, transport } = setup([]);

      await expect(transport.sendText('T1:U555', 'Ready')).rejects.toThrow(
        'No brand has installed the Slack app in this workspace',
      );
      expect(requests).toHaveLength(0);
    });

    it('shows an image, and sends a video as its link', async () => {
      const { requests, transport } = setup();

      await transport.sendMedia('T1:U555', {
        caption: 'Your image',
        kind: 'photo',
        url: 'https://cdn.genfeed.ai/a.png',
      });
      await transport.sendMedia('T1:U555', {
        kind: 'video',
        url: 'https://cdn.genfeed.ai/a.mp4',
      });

      const [image, video] = requests
        .filter(({ url }) => url.endsWith('/chat.postMessage'))
        .map(({ body }) => body);
      expect(image).toMatchObject({
        blocks: [
          { text: { text: 'Your image' } },
          {
            alt_text: 'Your image',
            image_url: 'https://cdn.genfeed.ai/a.png',
            type: 'image',
          },
        ],
      });
      expect(video).toMatchObject({
        blocks: [
          { text: { text: '<https://cdn.genfeed.ai/a.mp4|Open the video>' } },
        ],
        text: 'https://cdn.genfeed.ai/a.mp4',
      });
    });

    it('points a person who mentioned the app to the direct message, only to them', async () => {
      const { requests, transport } = setup();

      await transport.pointToDirectMessages({
        channel: 'C9',
        remoteUserId: 'T1:U555',
      });

      expect(requests).toEqual([
        {
          body: expect.objectContaining({ channel: 'C9', user: 'U555' }),
          token: 'xoxb-t1',
          url: `${API}/chat.postEphemeral`,
        },
      ]);
    });

    it('does not fail the message when the pointer cannot be sent', async () => {
      const { transport } = setup([]);

      await expect(
        transport.pointToDirectMessages({
          channel: 'C9',
          remoteUserId: 'T1:U555',
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('presses', () => {
    it('takes the buttons off the pressed message', async () => {
      const { requests, transport } = setup();
      await transport.rememberPress(press());

      const pressed = transport.readPress(press());
      if (!pressed) throw new Error('the press was not read');
      await transport.removeButtons(pressed);

      expect(requests).toEqual([
        {
          body: {
            blocks: [
              { text: { text: 'Draft', type: 'mrkdwn' }, type: 'section' },
            ],
            replace_original: true,
            text: 'Draft',
          },
          token: undefined,
          url: RESPONSE_URL,
        },
      ]);
    });

    it('answers a press privately when that answer is the only one', async () => {
      const { requests, transport } = setup();
      await transport.rememberPress(press());
      const pressed = transport.readPress(press());
      if (!pressed) throw new Error('the press was not read');

      await transport.acknowledgePress(pressed, {
        isOnlyReply: false,
        text: 'Working on it',
      });
      await transport.acknowledgePress(pressed, {
        isOnlyReply: true,
        text: 'Already published',
      });

      expect(requests.map(({ body }) => body)).toEqual([
        {
          replace_original: false,
          response_type: 'ephemeral',
          text: 'Already published',
        },
      ]);
    });

    it('sends nothing for a press it does not remember', async () => {
      const { requests, transport } = setup();
      const pressed = transport.readPress(press());
      if (!pressed) throw new Error('the press was not read');

      await transport.removeButtons(pressed);
      await transport.acknowledgePress(pressed, {
        isOnlyReply: true,
        text: 'Already published',
      });

      expect(requests).toHaveLength(0);
    });
  });
});
