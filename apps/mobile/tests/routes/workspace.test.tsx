import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Alert, AppState, Text } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import Workspace from '@/app/(protected)/workspace';
import { useMobileAuth } from '@/contexts/auth-context';
import { useWorkspace, WorkspaceProvider } from '@/contexts/workspace-context';
import { apiRequest } from '@/services/api/base-http.service';
import {
  clearRequestScope,
  loadRequestScope,
} from '@/services/api/request-scope';

vi.mock('@/services/api/base-http.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiRequest: vi.fn(),
}));

const getToken = async () => 'token';
const back = vi.fn();
const dismissTo = vi.fn();
const started = vi.fn();

/** The account's workspace on the server, shared by every device. */
const server = { brandId: 'acme-one', organizationId: 'acme' };
const refused = new Set<string>();

const organization = (id: string, brands: string[]) => ({
  brands: brands.map((name) => ({
    id: `${id}-${name.toLowerCase()}`,
    label: `${id} ${name}`,
    logoUrl: null,
    slug: name,
  })),
  id,
  label: `${id} team`,
});

async function answer(_token: string, endpoint: string) {
  if (refused.has(endpoint)) throw new Error('Refused');
  if (endpoint === 'auth/bootstrap') return { access: { ...server } };
  if (endpoint === 'organizations') {
    return [
      organization('acme', ['One', 'Two']),
      organization('globex', ['One', 'Two']),
    ];
  }
  if (endpoint === 'posts') return { data: [] };
  const [kind, id, action] = endpoint.split('/').slice(-3);
  if (kind === 'organizations' && action === 'activate') {
    // Opening an organization goes to the brand last used in it.
    server.organizationId = id ?? '';
    server.brandId = `${id}-one`;
    return {};
  }
  if (endpoint.startsWith('users/me/brands/')) {
    const brandId = endpoint.split('/').at(-1) ?? '';
    if (!brandId.startsWith(server.organizationId))
      throw new Error('No access');
    server.brandId = brandId;
    return {};
  }
  throw new Error(`Unexpected ${endpoint}`);
}

function Current() {
  const { brandLabel, organizationLabel, visit } = useWorkspace();
  useEffect(() => void started(), []);
  return (
    <>
      <Text>{`${organizationLabel} / ${brandLabel}`}</Text>
      <Text>{`Visit ${visit}`}</Text>
    </>
  );
}

const show = () =>
  render(
    <WorkspaceProvider>
      <Current />
      <Workspace />
    </WorkspaceProvider>,
  );

const pick = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('radio', { name }));
  });

beforeEach(() => {
  vi.clearAllMocks();
  refused.clear();
  Object.assign(server, { brandId: 'acme-one', organizationId: 'acme' });
  vi.mocked(apiRequest).mockImplementation(answer as typeof apiRequest);
  vi.mocked(useMobileAuth).mockReturnValue({ ...useMobileAuth(), getToken });
  vi.mocked(useRouter).mockReturnValue({
    ...useRouter(),
    back,
    dismissTo,
  });
});

it('opens a brand of another organization and starts the screens again', async () => {
  show();
  expect(await screen.findByText('acme team / acme One')).toBeTruthy();
  await loadRequestScope('token');
  await pick('globex Two, globex team');
  expect(await screen.findByText('globex team / globex Two')).toBeTruthy();
  expect(server).toEqual({ brandId: 'globex-two', organizationId: 'globex' });
  expect(started).toHaveBeenCalledTimes(2);
  // The thread that was open belongs to the old brand.
  expect(dismissTo).toHaveBeenCalledExactlyOnceWith({
    params: expect.objectContaining({ thread: '' }),
    pathname: '/agent',
  });
  // Requests with the same token must not keep the old workspace.
  expect(await loadRequestScope('token')).toEqual(server);
});

it('changes only the brand inside the same organization', async () => {
  show();
  await screen.findByText('acme team / acme One');
  await pick('acme Two, acme team');
  expect(await screen.findByText('acme team / acme Two')).toBeTruthy();
  expect(
    vi
      .mocked(apiRequest)
      .mock.calls.some(([, endpoint]) => endpoint.endsWith('/activate')),
  ).toBe(false);
});

it('stays put and says why when the switch is refused', async () => {
  refused.add('organizations/globex/activate');
  show();
  await screen.findByText('acme team / acme One');
  await pick('globex One, globex team');
  expect(Alert.alert).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    'Refused',
  );
  expect(dismissTo).not.toHaveBeenCalled();
  expect(screen.getByText('acme team / acme One')).toBeTruthy();
  expect(started).toHaveBeenCalledTimes(1);
});

it('says why when only the organization could be opened', async () => {
  refused.add('users/me/brands/globex-two');
  show();
  await screen.findByText('acme team / acme One');
  await pick('globex Two, globex team');
  expect(await screen.findByText('globex team / globex One')).toBeTruthy();
  expect(Alert.alert).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    'Refused',
  );
});

it('does not claim a switch it could not read back', async () => {
  show();
  await screen.findByText('acme team / acme One');
  refused.add('organizations');
  await pick('acme Two, acme team');
  expect(Alert.alert).toHaveBeenCalledOnce();
  expect(dismissTo).not.toHaveBeenCalled();
});

it('does not keep a workspace that was read before a switch', async () => {
  clearRequestScope();
  let finishRead = (_: unknown) => {};
  vi.mocked(apiRequest).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve as typeof finishRead;
      }) as never,
  );
  const reading = loadRequestScope('token');
  const old = { access: { ...server } };
  server.brandId = 'acme-two';
  clearRequestScope();
  finishRead(old);
  expect(await reading).toEqual(server);
  expect(await loadRequestScope('token')).toEqual(server);
});

it('follows a change made on the computer when the app is opened again', async () => {
  show();
  await screen.findByText('acme team / acme One');
  Object.assign(server, { brandId: 'globex-one', organizationId: 'globex' });
  const reopen = vi.mocked(AppState.addEventListener).mock.calls.at(-1)?.[1];
  await act(async () => reopen?.('active'));
  expect(await screen.findByText('globex team / globex One')).toBeTruthy();
});

it('starts a new visit only when the workspace changes', async () => {
  // An open thread remembers its visit, and closes when the visit is over.
  const visit = () => Number(screen.getByText(/^Visit /).textContent?.slice(6));
  show();
  await screen.findByText('acme team / acme One');
  const first = visit();
  const reopen = async () => {
    const listener = vi.mocked(AppState.addEventListener).mock.calls.at(-1);
    await act(async () => listener?.[1]('active'));
  };

  await reopen();
  expect(visit()).toBe(first);

  await pick('acme Two, acme team');
  await screen.findByText('acme team / acme Two');
  const second = visit();
  expect(second).toBeGreaterThan(first);

  Object.assign(server, { brandId: 'globex-one', organizationId: 'globex' });
  await reopen();
  await screen.findByText('globex team / globex One');
  expect(visit()).toBeGreaterThan(second);
});

it('closes when the current brand is chosen', async () => {
  show();
  await screen.findByText('acme team / acme One');
  await pick('acme One, acme team');
  expect(back).toHaveBeenCalledOnce();
});
