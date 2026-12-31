// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import { getMcpSupportedScopes } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OAuthConsentPage from './page';

const useAuthMock = vi.fn();
const useSearchParamsMock = vi.fn();
const resolveAuthTokenMock = vi.fn();
const redirectMock = vi.fn();
const loginPropsMock = vi.fn();
const getMyOrganizationsMock = vi.fn();
const findOrganizationBrandsMock = vi.fn();

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => useAuthMock(),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: (...args: unknown[]) => resolveAuthTokenMock(...args),
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({
      findOrganizationBrands: (id: string) => findOrganizationBrandsMock(id),
      getMyOrganizations: () => getMyOrganizationsMock(),
    }),
  },
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apiEndpoint: 'https://api.genfeed.ai/v1',
  },
}));

vi.mock('@app/(public)/login/login-better-auth', () => ({
  default: (props: { title?: string }) => {
    loginPropsMock(props);
    return <h1>{props.title}</h1>;
  },
}));

vi.mock('./redirect', () => ({
  redirectToOAuthClient: (target: string) => redirectMock(target),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => useSearchParamsMock(),
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@/components/layouts/auth/AuthFormLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    asChild,
    children,
    disabled,
    onClick,
  }: {
    asChild?: boolean;
    children: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) =>
    asChild ? (
      children
    ) : (
      <button disabled={disabled} type="button" onClick={onClick}>
        {children}
      </button>
    ),
}));

vi.mock('@ui/primitives/select', () => ({
  SelectField: ({
    children,
    isDisabled,
    label,
    onChange,
    value,
  }: {
    children: ReactNode;
    isDisabled?: boolean;
    label?: string;
    onChange?: (event: { target: { value: string } }) => void;
    value?: string;
  }) => (
    <label>
      {label}
      <select
        disabled={isDisabled}
        value={value ?? ''}
        onChange={(event) => onChange?.({ target: event.target })}
      >
        <option value="">Choose</option>
        {children}
      </select>
    </label>
  ),
}));

function oauthParams(overrides: Record<string, string> = {}) {
  return new URLSearchParams({
    client_id: 'oauth_client',
    client_name: 'Claude',
    code_challenge: 'a'.repeat(43),
    code_challenge_method: 'S256',
    redirect_uri: 'https://claude.ai/oauth/callback',
    resource: 'https://mcp.genfeed.ai/mcp',
    scope: 'videos:read images:create',
    state: 'oauth-state-1234567890',
    ...overrides,
  });
}

function mockDecisionResponse(
  redirectUrl = 'https://claude.ai/oauth/callback?code=one-time',
): void {
  globalThis.fetch = vi.fn(async () => {
    return new Response(
      JSON.stringify({
        redirectUrl,
      }),
      { headers: { 'content-type': 'application/json' }, status: 200 },
    );
  }) as typeof fetch;
}

function lastDecisionBody(): Record<string, unknown> {
  const call = vi.mocked(globalThis.fetch).mock.calls.at(-1);
  const init = call?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

describe('OAuthConsentPage', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    useSearchParamsMock.mockReturnValue(oauthParams());
    useAuthMock.mockReturnValue({
      getToken: vi.fn(),
      isLoaded: true,
      isSignedIn: true,
    });
    resolveAuthTokenMock.mockResolvedValue('session-token');
    redirectMock.mockReset();
    getMyOrganizationsMock.mockResolvedValue([
      { id: 'org-1', label: 'First workspace', isActive: true },
    ]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  it('starts on all organizations and all brands, with the brand choice disabled', async () => {
    getMyOrganizationsMock.mockResolvedValue([
      { id: 'org-1', label: 'First workspace', isActive: true },
      { id: 'org-2', label: 'Second workspace', isActive: false },
    ]);
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    expect(await screen.findByLabelText('Organization')).toHaveValue('all');
    expect(screen.getByLabelText('Brand')).toBeDisabled();
    expect(
      screen.getByText('2 organizations, starts in First workspace'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Authorize' })).toBeEnabled();
  });

  it('sends the chosen organization when the user picks one instead of all', async () => {
    getMyOrganizationsMock.mockResolvedValue([
      { id: 'org-1', label: 'First workspace', isActive: true },
      { id: 'org-2', label: 'Second workspace', isActive: false },
    ]);
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    fireEvent.change(await screen.findByLabelText('Organization'), {
      target: { value: 'org-2' },
    });
    expect(screen.getByText('Videos')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).toMatchObject({
      approved: true,
      organizationId: 'org-2',
    });
    expect(lastDecisionBody()).not.toHaveProperty('allowOrganizationSwitching');
  });

  describe('with several organizations', () => {
    beforeEach(() => {
      getMyOrganizationsMock.mockResolvedValue([
        { id: 'org-1', label: 'First workspace', isActive: true },
        { id: 'org-2', label: 'Second workspace', isActive: false },
      ]);
      mockDecisionResponse();
    });

    it('keeps the connection to one organization when a specific one is chosen', async () => {
      render(<OAuthConsentPage />);
      fireEvent.change(await screen.findByLabelText('Organization'), {
        target: { value: 'org-1' },
      });

      fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
      await waitFor(() => expect(redirectMock).toHaveBeenCalled());
      expect(lastDecisionBody()).toMatchObject({ organizationId: 'org-1' });
      expect(lastDecisionBody()).not.toHaveProperty(
        'allowOrganizationSwitching',
      );
    });

    it('grants every organization when the user chooses all of them', async () => {
      render(<OAuthConsentPage />);
      expect(await screen.findByLabelText('Organization')).toHaveValue('all');
      expect(screen.getByRole('button', { name: 'Authorize' })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
      await waitFor(() => expect(redirectMock).toHaveBeenCalled());
      expect(lastDecisionBody()).toMatchObject({
        allowOrganizationSwitching: true,
        approved: true,
      });
      // The connection starts in the first organization, the one the screen names.
      expect(lastDecisionBody()).toMatchObject({ organizationId: 'org-1' });
      expect(lastDecisionBody()).not.toHaveProperty('brandId');
    });

    it('offers all organizations to the Claude connector too', async () => {
      useSearchParamsMock.mockReturnValue(
        oauthParams({ resource: 'https://mcp.genfeed.ai/mcp/claude' }),
      );
      render(<OAuthConsentPage />);
      expect(await screen.findByLabelText('Organization')).toHaveValue('all');

      fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
      await waitFor(() => expect(redirectMock).toHaveBeenCalled());
      expect(lastDecisionBody()).toMatchObject({
        allowOrganizationSwitching: true,
        organizationId: 'org-1',
      });
    });
  });

  it('offers no all-organizations choice with a single organization', async () => {
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    await screen.findByText('First workspace');
    expect(screen.queryByText('All organizations')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).not.toHaveProperty('allowOrganizationSwitching');
  });

  it('starts on all brands and sends no brand limit', async () => {
    getMyOrganizationsMock.mockResolvedValue([
      {
        brand: { id: 'brand-2', label: 'Second brand' },
        id: 'org-1',
        isActive: true,
        label: 'First workspace',
      },
    ]);
    findOrganizationBrandsMock.mockResolvedValue([
      { id: 'brand-1', label: 'First brand' },
      { id: 'brand-2', label: 'Second brand' },
    ]);
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    const picker = await screen.findByLabelText('Brand');
    expect(picker).toHaveValue('');
    expect(screen.getByText('First workspace, all brands')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).not.toHaveProperty('brandId');
  });

  it('limits the connection to the one brand the user picks', async () => {
    findOrganizationBrandsMock.mockResolvedValue([
      { id: 'brand-1', label: 'First brand' },
      { id: 'brand-2', label: 'Second brand' },
    ]);
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    await screen.findByRole('option', { name: 'Second brand' });
    fireEvent.change(screen.getByLabelText('Brand'), {
      target: { value: 'brand-2' },
    });
    expect(
      screen.getByText('First workspace, Second brand only'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).toMatchObject({ brandId: 'brand-2' });
  });

  it('offers no Brand Kit choice when the client asks for it, whichever brand is picked', async () => {
    useSearchParamsMock.mockReturnValue(
      oauthParams({ scope: 'brands:read brand-kit:write' }),
    );
    findOrganizationBrandsMock.mockResolvedValue([
      { id: 'brand-1', label: 'First brand' },
    ]);
    render(<OAuthConsentPage />);
    await screen.findByRole('option', { name: 'First brand' });
    fireEvent.change(screen.getByLabelText('Brand'), {
      target: { value: 'brand-1' },
    });
    expect(
      screen.queryByRole('checkbox', { name: 'Brand kit' }),
    ).not.toBeInTheDocument();
  });

  it('shows the sole organization and grants it without another step', async () => {
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    await screen.findByText('First workspace');
    expect(screen.queryByLabelText('Organization')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).toMatchObject({ organizationId: 'org-1' });
  });

  it('cannot grant while membership discovery is pending but can deny', async () => {
    getMyOrganizationsMock.mockReturnValue(new Promise(() => {}));
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    expect(screen.getByRole('button', { name: 'Authorize' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).toMatchObject({ approved: false });
    expect(lastDecisionBody()).not.toHaveProperty('organizationId');
  });

  it.each(['error', 'empty'])(
    'blocks approval after a membership %s',
    async (failure) => {
      if (failure === 'error') {
        getMyOrganizationsMock.mockRejectedValue(
          new Error('Membership unavailable'),
        );
      } else {
        getMyOrganizationsMock.mockResolvedValue([]);
      }
      mockDecisionResponse();
      render(<OAuthConsentPage />);
      await screen.findByRole('alert');
      expect(screen.getByRole('button', { name: 'Authorize' })).toBeDisabled();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['https://claude.ai/oauth/callback', 'Returns to claude.ai'],
    [
      'cursor://anysphere.cursor-mcp/oauth/callback',
      'Returns to cursor://anysphere.cursor-mcp',
    ],
    ['com.genfeed.desktop:/oauth/callback', 'Returns to com.genfeed.desktop:'],
  ])(
    'names the app a %s redirect returns to',
    async (redirectUri, expected) => {
      useSearchParamsMock.mockReturnValue(
        oauthParams({ redirect_uri: redirectUri }),
      );

      render(<OAuthConsentPage />);

      expect(screen.getByText(expected)).toBeInTheDocument();
      await screen.findByText('First workspace');
    },
  );

  it('offers every sign-in and sign-up path in place, returning to this request (#6268)', () => {
    useAuthMock.mockReturnValue({
      getToken: vi.fn(),
      isLoaded: true,
      isSignedIn: false,
    });

    render(<OAuthConsentPage />);

    expect(
      screen.getByRole('heading', { name: /^Connect .+ to Genfeed$/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Authorize' }),
    ).not.toBeInTheDocument();
    expect(loginPropsMock).toHaveBeenCalled();
    const [{ callbackURL }] = loginPropsMock.mock.lastCall as [
      { callbackURL: string },
    ];

    const consentUrl = new URL(callbackURL, 'https://app.genfeed.ai');
    expect(consentUrl.pathname).toBe('/oauth/consent');
    expect(consentUrl.searchParams.get('client_id')).toBe('oauth_client');
    expect(consentUrl.searchParams.get('resource')).toBe(
      'https://mcp.genfeed.ai/mcp',
    );
  });

  it('lets the user narrow access with a dropdown and sends only those scopes', async () => {
    useSearchParamsMock.mockReturnValue(
      oauthParams({
        scope: 'videos:read videos:create posts:draft posts:schedule',
      }),
    );
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    await screen.findByText('First workspace');

    fireEvent.change(screen.getByLabelText('Access level'), {
      target: { value: 'read' },
    });
    expect(screen.getByText('Videos')).toBeInTheDocument();
    expect(screen.queryByText('Post scheduling')).not.toBeInTheDocument();
    expect(screen.queryByText(/approve its own queued actions/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).toMatchObject({
      scope: 'videos:read posts:read credentials:read',
    });
  });

  it('keeps the client request untouched at the default access level', async () => {
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    await screen.findByText('First workspace');
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).toMatchObject({
      scope: 'videos:read images:create',
    });
  });

  it('offers no access choice when the request is already read-only', async () => {
    useSearchParamsMock.mockReturnValue(oauthParams({ scope: 'videos:read' }));
    render(<OAuthConsentPage />);
    await screen.findByText('First workspace');
    expect(screen.queryByLabelText('Access level')).not.toBeInTheDocument();
  });

  it('groups every permission into what the client gets, what can be added and what is left out', async () => {
    useSearchParamsMock.mockReturnValue(
      oauthParams({ scope: 'videos:read posts:draft' }),
    );
    render(<OAuthConsentPage />);
    await screen.findByText('First workspace');

    expect(screen.getAllByRole('listitem')).toHaveLength(23);
    expect(screen.getByText('Drafts').closest('li')).not.toHaveAttribute(
      'aria-disabled',
    );
    // Not requested, so it is offered unticked rather than granted.
    expect(
      screen.getByRole('checkbox', { name: 'Scheduling' }),
    ).not.toBeChecked();
    const granted = screen.getByRole('region', {
      name: 'Claude will have access to',
    });
    expect(
      within(granted)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Videos', 'Posts', 'Connected accounts', 'Drafts']);
    expect(
      within(screen.getByRole('region', { name: 'Optional' })).getByRole(
        'checkbox',
        { name: 'Scheduling' },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Not included' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Access level'), {
      target: { value: 'read' },
    });
    expect(
      within(screen.getByRole('region', { name: 'Not included' })).getByText(
        'Drafts',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Scheduling').closest('li')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  describe('a client that still sends the permission list it first learned', () => {
    const oldRequest = API_KEY_SCOPE_PRESETS.mcp.join(' ');

    async function renderConsent(overrides: Record<string, string> = {}) {
      useSearchParamsMock.mockReturnValue(
        oauthParams({ scope: oldRequest, ...overrides }),
      );
      mockDecisionResponse();
      render(<OAuthConsentPage />);
      await screen.findByText('First workspace');
    }

    async function authorizedScopes(): Promise<string[]> {
      fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
      await waitFor(() => expect(redirectMock).toHaveBeenCalled());
      return String(lastDecisionBody().scope).split(' ');
    }

    it('offers workflows unticked and adds nothing on its own', async () => {
      await renderConsent();
      expect(
        screen.getByRole('checkbox', { name: 'Workflows' }),
      ).not.toBeChecked();
      expect(screen.getByText(/Claude did not ask for/)).toBeInTheDocument();
      // What it asked for is not a choice here.
      expect(screen.queryByRole('checkbox', { name: 'Videos' })).toBeNull();
      expect(await authorizedScopes()).toEqual([...API_KEY_SCOPE_PRESETS.mcp]);
    });

    it('adds only the permission the user ticks', async () => {
      await renderConsent();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Workflows' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Knowledge' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Knowledge' }));
      expect(screen.getByRole('checkbox', { name: 'Workflows' })).toBeChecked();
      expect(await authorizedScopes()).toEqual([
        ...API_KEY_SCOPE_PRESETS.mcp,
        'posts:read',
        'credentials:read',
        'workflows:read',
        'workflows:write',
      ]);
    });

    it('keeps an added permission inside the chosen access level', async () => {
      await renderConsent();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Workflows' }));
      fireEvent.change(screen.getByLabelText('Access level'), {
        target: { value: 'read' },
      });
      const scopes = await authorizedScopes();
      expect(scopes).toContain('workflows:read');
      expect(scopes.filter((scope) => !scope.endsWith(':read'))).toEqual([]);
    });

    it('still reads posts and channels when a posting request is cut to read only', async () => {
      await renderConsent();
      fireEvent.change(screen.getByLabelText('Access level'), {
        target: { value: 'read' },
      });
      for (const name of ['Posts', 'Connected accounts']) {
        expect(screen.getByText(name).closest('li')).not.toHaveAttribute(
          'aria-disabled',
        );
      }
      const scopes = await authorizedScopes();
      expect(scopes).toEqual(
        expect.arrayContaining(['posts:read', 'credentials:read']),
      );
      expect(scopes.filter((scope) => !scope.endsWith(':read'))).toEqual([]);
    });

    it('adds no post access to a request without any', async () => {
      await renderConsent({ scope: 'videos:read' });
      expect(await authorizedScopes()).toEqual(['videos:read']);
    });

    it('falls back to the request when the chosen level goes away with the added permission', async () => {
      await renderConsent({ scope: 'skills:write' });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Workflows' }));
      fireEvent.change(screen.getByLabelText('Access level'), {
        target: { value: 'read' },
      });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Workflows' }));
      expect(await authorizedScopes()).toEqual(['skills:write']);
    });

    it('offers nothing the Claude connector cannot grant', async () => {
      await renderConsent({ resource: 'https://mcp.genfeed.ai/mcp/claude' });
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.queryByText(/did not ask for/)).toBeNull();
    });
  });

  it.each(getMcpSupportedScopes('standard'))(
    'shows what it grants when a client asks for %s',
    async (scope) => {
      useSearchParamsMock.mockReturnValue(oauthParams({ scope }));
      render(<OAuthConsentPage />);
      await screen.findByText('First workspace');

      expect(
        screen
          .getAllByRole('listitem')
          .filter((tile) => !tile.hasAttribute('aria-disabled')),
      ).not.toHaveLength(0);
    },
  );

  it.each([
    [
      'drafts',
      'posts:draft brand-kit:write workflows:read social-inbox:read knowledge:write posts:read credentials:read',
    ],
    ['read', 'workflows:read social-inbox:read posts:read credentials:read'],
  ])(
    'keeps the module access that fits the %s level and drops what acts outside Genfeed',
    async (level, expected) => {
      useSearchParamsMock.mockReturnValue(
        oauthParams({
          scope:
            'posts:draft posts:schedule brand-kit:write brand-settings:write organization-settings:write ads:write workflows:read workflows:write social-inbox:read social-inbox:write knowledge:write agent-chat:write',
        }),
      );
      mockDecisionResponse();
      render(<OAuthConsentPage />);
      await screen.findByText('First workspace');
      fireEvent.change(screen.getByLabelText('Access level'), {
        target: { value: level },
      });

      fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
      await waitFor(() => expect(redirectMock).toHaveBeenCalled());
      expect(lastDecisionBody()).toMatchObject({ scope: expected });
    },
  );

  it('greys out the media tiles on the Claude connector and invites to the full connection', async () => {
    useSearchParamsMock.mockReturnValue(
      oauthParams({
        resource: 'https://mcp.genfeed.ai/mcp/claude',
        scope: 'videos:read articles:read',
      }),
    );
    getMyOrganizationsMock.mockResolvedValue([
      { id: 'org-1', isActive: true, label: 'First workspace', slug: 'first' },
    ]);
    render(<OAuthConsentPage />);
    await screen.findByText('First workspace');

    expect(screen.getByText('Videos').closest('li')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByText('Articles').closest('li')).not.toHaveAttribute(
      'aria-disabled',
    );
    expect(
      screen.getByRole('link', { name: /Connect all tools/ }),
    ).toHaveAttribute(
      'href',
      '/first/~/agent?settings=organization%2Fagent-connections',
    );
  });

  it.each([
    ['Codex', 'http://127.0.0.1:50140/callback', 1],
    ['OpenAI Codex', 'http://localhost:50140/callback', 1],
    ['Codex', 'http://[::1]:50140/callback', 1],
    ['Codex', 'https://example.com/callback', 0],
    ['Another MCP client', 'http://127.0.0.1:50140/callback', 0],
  ])(
    'shows the Codex handoff to %s at %s only for Codex loopback',
    async (clientName, redirectUri, expectedNoticeCount) => {
      useSearchParamsMock.mockReturnValue(
        oauthParams({ client_name: clientName, redirect_uri: redirectUri }),
      );

      render(<OAuthConsentPage />);
      await screen.findByText('First workspace');

      expect(screen.queryAllByText(/expect a localhost tab/i)).toHaveLength(
        expectedNoticeCount,
      );
      expect(
        screen.queryAllByText(
          /return to codex and ask it to list your genfeed brands/i,
        ),
      ).toHaveLength(expectedNoticeCount);
    },
  );

  it('shows the official mark of the requesting client', async () => {
    useSearchParamsMock.mockReturnValue(
      oauthParams({
        client_name: 'Codex',
        redirect_uri: 'http://127.0.0.1:1455/cb',
      }),
    );
    const { container } = render(<OAuthConsentPage />);
    await screen.findByText('First workspace');

    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/assets/branding/agent-logos/openai.svg',
    );
  });

  it.each<[string, string]>([
    ['Claude Helper', 'https://evil.example/cb'],
    ['Claude', 'https://claude.ai.evil.example/cb'],
    ['Not Cursor', 'myapp://cb'],
    ['Codex', 'https://evil.example/cb'],
  ])(
    'shows no vendor mark for %s returning to %s',
    async (clientName, redirectUri) => {
      useSearchParamsMock.mockReturnValue(
        oauthParams({ client_name: clientName, redirect_uri: redirectUri }),
      );
      const { container } = render(<OAuthConsentPage />);
      await screen.findByText('First workspace');

      expect(container.querySelector('img')).toBeNull();
    },
  );

  it('offers only the organization on the admin endpoint, never all', async () => {
    useSearchParamsMock.mockReturnValue(
      oauthParams({ resource: 'https://mcp.genfeed.ai/mcp/admin' }),
    );
    getMyOrganizationsMock.mockResolvedValue([
      { id: 'org-1', isActive: true, label: 'First workspace', slug: 'first' },
      {
        id: 'org-2',
        isActive: false,
        label: 'Second workspace',
        slug: 'second',
      },
    ]);
    mockDecisionResponse();
    render(<OAuthConsentPage />);
    await screen.findByLabelText('Organization');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Authorize' })).toBeEnabled(),
    );
    expect(screen.queryByText('All organizations')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    await waitFor(() => expect(redirectMock).toHaveBeenCalled());
    expect(lastDecisionBody()).toMatchObject({ organizationId: 'org-1' });
    expect(lastDecisionBody()).not.toHaveProperty('allowOrganizationSwitching');
  });

  it('links the Claude invite to the organization the user picked', async () => {
    useSearchParamsMock.mockReturnValue(
      oauthParams({
        resource: 'https://mcp.genfeed.ai/mcp/claude',
        scope: 'videos:read articles:read',
      }),
    );
    getMyOrganizationsMock.mockResolvedValue([
      { id: 'org-1', isActive: true, label: 'First workspace', slug: 'first' },
      {
        id: 'org-2',
        isActive: false,
        label: 'Second workspace',
        slug: 'second',
      },
    ]);
    render(<OAuthConsentPage />);
    fireEvent.change(await screen.findByLabelText('Organization'), {
      target: { value: 'org-2' },
    });

    expect(
      screen.getByRole('link', { name: /Connect all tools/ }),
    ).toHaveAttribute(
      'href',
      '/second/~/agent?settings=organization%2Fagent-connections',
    );
  });

  it('shows human-readable scope labels', async () => {
    render(<OAuthConsentPage />);

    expect(screen.getByText('Videos')).toBeInTheDocument();
    expect(screen.getByText('Images')).toBeInTheDocument();
    expect(screen.getByText('Returns to claude.ai')).toBeInTheDocument();
    await screen.findByText('First workspace');
  });

  it.each<[string, string | null, 'granted' | 'offered' | 'unavailable']>([
    ['https://mcp.genfeed.ai/mcp', null, 'granted'],
    ['https://mcp.genfeed.ai/mcp', 'videos:read', 'offered'],
    ['https://mcp.genfeed.ai/mcp/claude', null, 'unavailable'],
  ])(
    'never shows ad account access as granted unless it is (%s, %s)',
    async (resource, scope, state) => {
      const params = oauthParams({ resource });
      if (scope === null) {
        params.delete('scope');
      } else {
        params.set('scope', scope);
      }
      useSearchParamsMock.mockReturnValue(params);

      render(<OAuthConsentPage />);
      await screen.findByText('First workspace');

      const tile = screen.getByText('Ads').closest('li');
      expect(tile?.hasAttribute('aria-disabled')).toBe(state === 'unavailable');
      const checkbox = screen.queryByRole('checkbox', { name: 'Ads' });
      if (state === 'offered') {
        expect(checkbox).not.toBeChecked();
      } else {
        expect(checkbox).toBeNull();
      }
    },
  );

  it.each<[string, string | null, boolean]>([
    ['https://mcp.genfeed.ai/mcp', null, false],
    ['https://mcp.genfeed.ai/mcp', API_KEY_SCOPE_PRESETS.mcp.join(' '), false],
    ['https://mcp.genfeed.ai/mcp/claude', null, false],
    ['https://mcp.genfeed.ai/mcp/admin', null, true],
    ['https://mcp.genfeed.ai/mcp/admin', 'videos:read', true],
  ])(
    'discloses admin access only on the admin endpoint (%s, %s)',
    async (resource, scope, expected) => {
      const params = oauthParams({ resource });
      if (scope === null) {
        params.delete('scope');
      } else {
        params.set('scope', scope);
      }
      useSearchParamsMock.mockReturnValue(params);

      render(<OAuthConsentPage />);
      await screen.findByText('First workspace');

      const notice = screen.queryByText(/approve its own queued actions/);
      if (expected) {
        expect(notice).toBeInTheDocument();
      } else {
        expect(notice).not.toBeInTheDocument();
      }
    },
  );

  it.each<[string, boolean]>([
    ['Authorize', true],
    ['Deny', false],
  ])(
    'posts the %s decision and performs a full redirect',
    async (label, approved) => {
      mockDecisionResponse();

      render(<OAuthConsentPage />);
      if (approved) {
        await waitFor(() =>
          expect(screen.getByRole('button', { name: label })).toBeEnabled(),
        );
      }
      fireEvent.click(screen.getByRole('button', { name: label }));

      await waitFor(() => {
        expect(globalThis.fetch).toHaveBeenCalledWith(
          'https://api.genfeed.ai/v1/oauth/authorize/decision',
          expect.objectContaining({
            body: expect.stringContaining(`"approved":${approved}`),
            headers: expect.objectContaining({
              Authorization: 'Bearer session-token',
            }),
            method: 'POST',
          }),
        );
        expect(redirectMock).toHaveBeenCalledWith(
          'https://claude.ai/oauth/callback?code=one-time',
        );
      });
    },
  );

  it('unlocks the page with a return link after handing off to a native app', async () => {
    mockDecisionResponse(
      'claude://claude.ai/mcp-auth-callback/sdk?code=one-time',
    );

    render(<OAuthConsentPage />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Authorize' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));

    const link = await screen.findByRole('link', { name: 'Return' });
    expect(link).toHaveAttribute(
      'href',
      'claude://claude.ai/mcp-auth-callback/sdk?code=one-time',
    );
    expect(screen.queryByRole('button', { name: 'Authorizing…' })).toBeNull();
  });

  it('resets a frozen submit state when restored from the back/forward cache', async () => {
    render(<OAuthConsentPage />);
    globalThis.fetch = vi.fn(() => new Promise(() => {})) as typeof fetch;
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Authorize' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));
    expect(
      await screen.findByRole('button', { name: 'Authorizing…' }),
    ).toBeDisabled();

    const event = new Event('pageshow') as PageTransitionEvent;
    Object.defineProperty(event, 'persisted', { value: true });
    fireEvent(window, event);

    expect(
      await screen.findByRole('button', { name: 'Authorize' }),
    ).toBeEnabled();
  });

  it('renders and submits a PKCE-only request that omits state', async () => {
    const params = oauthParams();
    params.delete('state');
    useSearchParamsMock.mockReturnValue(params);
    mockDecisionResponse();

    render(<OAuthConsentPage />);

    expect(
      screen.queryByText('Invalid authorization request'),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Authorize' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Authorize' }));

    await waitFor(() => {
      expect(redirectMock).toHaveBeenCalledWith(
        'https://claude.ai/oauth/callback?code=one-time',
      );
    });
    const body = lastDecisionBody();
    expect(body).not.toHaveProperty('state');
    expect(body).toMatchObject({
      approved: true,
      code_challenge_method: 'S256',
      resource: 'https://mcp.genfeed.ai/mcp',
    });
  });

  it('forwards a supplied state unchanged', async () => {
    const state = 'short:state/with?reserved=chars';
    useSearchParamsMock.mockReturnValue(oauthParams({ state }));
    mockDecisionResponse();

    render(<OAuthConsentPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));

    await waitFor(() => {
      expect(redirectMock).toHaveBeenCalled();
    });
    expect(lastDecisionBody()).toMatchObject({ approved: false, state });
  });

  it('still rejects a request missing a PKCE challenge', () => {
    const params = oauthParams();
    params.delete('code_challenge');
    useSearchParamsMock.mockReturnValue(params);

    render(<OAuthConsentPage />);

    expect(
      screen.getByText('Invalid authorization request'),
    ).toBeInTheDocument();
  });
});
