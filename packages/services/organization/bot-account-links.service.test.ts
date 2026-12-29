import { CredentialPlatform } from '@genfeedai/contracts';
import { BotAccountLinksService } from '@services/organization/bot-account-links.service';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

const CODE = 'a'.repeat(48);

/** Answer every request from memory and keep what was sent. */
function createService(data: unknown) {
  const sent: InternalAxiosRequestConfig[] = [];
  const adapter: AxiosAdapter = async (config) => {
    sent.push(config);
    return { config, data, headers: {}, status: 200, statusText: 'OK' };
  };
  const service = new BotAccountLinksService('token');
  (
    service as unknown as { instance: { defaults: { adapter: AxiosAdapter } } }
  ).instance.defaults.adapter = adapter;
  return { sent, service };
}

describe('BotAccountLinksService', () => {
  it('starts a link for the chosen chat app', async () => {
    const start = { code: CODE, expiresAt: 'later', url: 'https://t.me/bot' };
    const { sent, service } = createService(start);

    await expect(service.start(CredentialPlatform.TELEGRAM)).resolves.toEqual(
      start,
    );

    expect(sent[0]?.url).toBe('challenges');
    expect(JSON.parse(String(sent[0]?.data))).toEqual({
      platform: CredentialPlatform.TELEGRAM,
    });
  });

  it('keeps the one-time code out of the address when reading and confirming', async () => {
    const { sent, service } = createService({ sender: null });

    await service.readChallenge(CODE);
    await service.confirm(CODE);

    expect(sent.map((request) => request.url)).toEqual([
      'challenges/status',
      'confirm',
    ]);
    for (const request of sent) {
      expect(`${request.baseURL}${request.url}`).not.toContain(CODE);
      expect(JSON.parse(String(request.data))).toEqual({ code: CODE });
    }
  });

  it('sends both codes in the body when Discord or Slack sends the person back', async () => {
    const { sent, service } = createService(undefined);

    await service.claimApprovedAccount(CODE, 'approval-code');

    expect(sent[0]?.url).toBe('approvals');
    expect(`${sent[0]?.baseURL}${sent[0]?.url}`).not.toContain(CODE);
    expect(JSON.parse(String(sent[0]?.data))).toEqual({
      authorizationCode: 'approval-code',
      code: CODE,
    });
  });

  it('names the connection, not an X account, when connecting X', async () => {
    const { sent, service } = createService(undefined);

    await service.connectXAccount('credential-x');

    expect(sent[0]?.url).toBe('x-accounts');
    expect(JSON.parse(String(sent[0]?.data))).toEqual({
      credentialId: 'credential-x',
    });
  });

  it('addresses the link being disconnected', async () => {
    const { sent, service } = createService(undefined);

    await service.unlink('link/1');

    expect(sent[0]?.method).toBe('delete');
    expect(sent[0]?.url).toBe('link%2F1');
  });
});
