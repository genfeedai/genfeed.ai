import {
  createCardDirectAnswers,
  verifyCardDirectAnswer,
} from '@mcp/services/mcp-card-direct-answer.util';

describe('card direct answers', () => {
  const session = {
    accessMode: 'claude' as const,
    apiKeyId: 'key-1',
    organizationId: 'org-1',
    role: 'user' as const,
    routeAccessMode: 'claude' as const,
    userId: 'user-1',
  };
  const url = 'https://mcp.example.test/card/approval';

  it('mints a ticket whose capability verifies to the grant', () => {
    const answers = createCardDirectAnswers(
      'service',
      url,
      session,
      () => 1000,
    );
    const ticket = answers?.mint('apr-1', 'digest');

    expect(ticket?.url).toBe(url);
    expect(
      verifyCardDirectAnswer('service', ticket?.capability, () => 2000),
    ).toEqual({
      accessMode: 'claude',
      apiKeyId: 'key-1',
      approvalId: 'apr-1',
      canSwitchOrganizations: undefined,
      expiresAt: 1000 + 10 * 60 * 1000,
      hasBrandKitEditAccess: undefined,
      organizationId: 'org-1',
      reviewDigest: 'digest',
      role: 'user',
      routeAccessMode: 'claude',
      userId: 'user-1',
    });
  });

  it('cannot answer without an API key, a member, a service key or an endpoint', () => {
    expect(
      createCardDirectAnswers('service', url, {
        ...session,
        apiKeyId: undefined,
      }),
    ).toBeNull();
    expect(
      createCardDirectAnswers('service', url, {
        ...session,
        userId: undefined,
      }),
    ).toBeNull();
    expect(createCardDirectAnswers('', url, session)).toBeNull();
    expect(createCardDirectAnswers('service', undefined, session)).toBeNull();
  });

  it('refuses an expired capability', () => {
    const ticket = createCardDirectAnswers(
      'service',
      url,
      session,
      () => 0,
    )?.mint('apr-1');

    expect(
      verifyCardDirectAnswer(
        'service',
        ticket?.capability,
        () => 11 * 60 * 1000,
      ),
    ).toBeNull();
  });

  it('refuses a capability signed with another service key', () => {
    const ticket = createCardDirectAnswers('other', url, session)?.mint(
      'apr-1',
    );

    expect(verifyCardDirectAnswer('service', ticket?.capability)).toBeNull();
  });

  it('refuses a capability whose grant was changed', () => {
    const ticket = createCardDirectAnswers('service', url, session)?.mint(
      'apr-1',
    );
    const [payload, signature] = (ticket?.capability ?? '').split('.');
    const grant = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    );
    const forged = Buffer.from(
      JSON.stringify({ ...grant, role: 'superadmin' }),
    ).toString('base64url');

    expect(
      verifyCardDirectAnswer('service', `${forged}.${signature}`),
    ).toBeNull();
  });

  it('refuses malformed capabilities', () => {
    expect(verifyCardDirectAnswer('service', undefined)).toBeNull();
    expect(verifyCardDirectAnswer('service', 'a.b.c')).toBeNull();
    expect(verifyCardDirectAnswer('service', 'not-signed')).toBeNull();
  });
});
