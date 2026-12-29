import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { getAgentProgramTemplate } from '@genfeedai/contracts/constants';
import type { ICreateAgentCampaignDto } from '@genfeedai/contracts/interfaces';
import type { CreateAgentCampaignFromTemplateInput } from '@services/automation/agent-campaigns.service';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentCampaignNewPage from '@/features/agents/campaigns/AgentCampaignNewPage';
import { useAgentCampaigns } from '@/features/agents/hooks/agent-campaigns/use-agent-campaigns';
import { useAgentStrategies } from '@/features/agents/hooks/agent-strategies/use-agent-strategies';

interface StoredAgent {
  agentType: string;
  brandId: string;
  id: string;
  label: string;
}

const NEW_PROGRAM = '/acme/demo/automation/campaigns/new';

const world = vi.hoisted(() => ({
  brand: { brandId: '', isReady: false, organizationId: '' },
  messages: [] as Array<[kind: string, text: string]>,
  server: null as unknown as ReturnType<typeof createServer>,
}));

/** Programs and agents in memory; every read is limited to a brand. */
function createServer() {
  const agents: StoredAgent[] = [
    {
      agentType: 'general',
      brandId: 'brand-one',
      id: 'agent-one',
      label: 'Existing Agent',
    },
    {
      agentType: 'general',
      brandId: 'brand-two',
      id: 'agent-two',
      label: 'Agent of another brand',
    },
  ];
  const programs: Array<
    ICreateAgentCampaignDto & { id: string; templateId?: string }
  > = [];
  const server = {
    agents,
    failure: null as Error | null,
    /** Reads of the Programs list wait for this. */
    listGate: Promise.resolve(),
    programs,
  };
  const store = (program: Omit<(typeof programs)[number], 'id'>) => {
    if (server.failure) throw server.failure;
    const stored = { ...program, id: `program-${programs.length + 1}` };
    programs.push(stored);
    return stored;
  };

  return Object.assign(server, {
    campaignsService: {
      create: async (dto: ICreateAgentCampaignDto) => store(dto),
      createFromTemplate: async (dto: CreateAgentCampaignFromTemplateInput) => {
        const program = store(dto as (typeof programs)[number]);
        for (const role of getAgentProgramTemplate(dto.templateId)?.roles ??
          []) {
          agents.push({
            agentType: role.agentType,
            brandId: 'brand-one',
            id: role.id,
            label: role.defaultLabel,
          });
        }
        return program;
      },
      list: async ({ brandId }: { brandId?: string }) => {
        await server.listGate;
        return programs.filter((program) => program.brandId === brandId);
      },
    },
    strategiesService: {
      list: async ({ brandId }: { brandId?: string }) =>
        agents.filter((agent) => !brandId || agent.brandId === brandId),
    },
  });
}

vi.mock('next/navigation', () => import('@app-tests/url-navigation.fake'));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => world.brand,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

vi.mock('@services/automation/agent-campaigns.service', () => ({
  AgentCampaignsService: { getInstance: () => world.server.campaignsService },
}));

vi.mock('@services/automation/agent-strategies.service', () => ({
  AgentStrategiesService: { getInstance: () => world.server.strategiesService },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (text: string) => world.messages.push(['error', text]),
      success: (text: string) => world.messages.push(['success', text]),
    }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

/** The Programs and agents another open view of the same brand shows. */
function OtherView() {
  const { campaigns } = useAgentCampaigns();
  const { strategies } = useAgentStrategies({ brandId: 'brand-one' });
  return (
    <ul aria-label="Other view">
      {[...campaigns, ...strategies].map(({ id, label }) => (
        <li key={id}>{label}</li>
      ))}
    </ul>
  );
}

function openPage(address = NEW_PROGRAM) {
  window.history.replaceState(null, '', address);
  return render(
    <>
      <AgentCampaignNewPage />
      <OtherView />
    </>,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );
}

const otherView = () => screen.getByRole('list', { name: 'Other view' });
const createButton = () =>
  screen.getByRole('button', { name: 'Create Program' });
const existingAgent = () =>
  screen.findByRole('checkbox', { name: 'Select Existing Agent' });

function setStartDate(value = '2026-08-20') {
  fireEvent.change(screen.getByLabelText(/Start Date/), { target: { value } });
}

describe('AgentCampaignNewPage', () => {
  beforeEach(() => {
    world.brand = {
      brandId: 'brand-one',
      isReady: true,
      organizationId: 'org-one',
    };
    world.messages = [];
    world.server = createServer();
  });

  it('opens the Creator Studio template from the legacy launch-team URL', async () => {
    openPage(`${NEW_PROGRAM}?template=creator-studio`);

    expect(
      screen.getByRole('radio', { name: /Creator Studio team/ }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText(/Program Label/)).toHaveValue(
      'Creator Studio team Program',
    );
    expect(await existingAgent()).not.toBeChecked();
  });

  it("offers only the open brand's agents", async () => {
    openPage();

    await existingAgent();

    expect(screen.queryByText('Agent of another brand')).toBeNull();
  });

  it('shows no form and no agents until the brand is known', async () => {
    world.brand = { brandId: '', isReady: false, organizationId: '' };
    window.history.replaceState(null, '', NEW_PROGRAM);
    const client = createTestQueryClient();

    render(<AgentCampaignNewPage />, { wrapper: queryClientWrapper(client) });
    await act(async () => {});

    expect(screen.getByText('Loading the selected brand…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create Program' })).toBeNull();
    // Nothing from the whole organization was loaded behind the message.
    expect(
      client
        .getQueryCache()
        .findAll({ predicate: ({ state }) => !!state.data }),
    ).toEqual([]);
  });

  it('asks for a brand on an organization page', () => {
    openPage('/acme/~/automation/campaigns/new');

    expect(screen.queryByText('Loading the selected brand…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create Program' })).toBeNull();
  });

  it('creates the team Program and opens it once the lists are current', async () => {
    const user = userEvent.setup();
    openPage(`${NEW_PROGRAM}?template=creator-studio`);
    await user.click(await existingAgent());
    setStartDate();
    let showList: () => void = () => undefined;
    world.server.listGate = new Promise((resolve) => {
      showList = resolve;
    });

    await user.click(createButton());

    await waitFor(() => expect(otherView()).toHaveTextContent('Script Writer'));
    expect(world.server.programs).toEqual([
      {
        agentStrategyIds: ['agent-one'],
        brandId: 'brand-one',
        brief: getAgentProgramTemplate('creator-studio')?.description,
        creditsAllocated: 0,
        endDate: undefined,
        id: 'program-1',
        label: 'Creator Studio team Program',
        startDate: '2026-08-20',
        templateId: 'creator-studio',
      },
    ]);
    // The Programs list is still loading, so the page has not moved on.
    expect(window.location.pathname).toBe(NEW_PROGRAM);

    showList();
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        '/acme/demo/automation/campaigns/program-1',
      ),
    );
    expect(otherView()).toHaveTextContent('Creator Studio team Program');
    expect(world.messages).toEqual([
      ['success', 'Program created successfully'],
    ]);
  });

  it('creates a blank draft Program from what was filled in', async () => {
    const user = userEvent.setup();
    openPage();
    await user.type(screen.getByLabelText(/Program Label/), ' Launch Plan ');
    setStartDate();
    fireEvent.change(screen.getByLabelText(/Credits/), {
      target: { value: '250' },
    });
    const hint = 'Select at least one agent for a blank Program.';
    expect(await screen.findByText(hint)).toBeInTheDocument();
    expect(createButton()).toBeDisabled();
    await user.click(await existingAgent());
    expect(screen.queryByText(hint)).toBeNull();

    await user.click(createButton());

    await waitFor(() =>
      expect(window.location.pathname).toBe(
        '/acme/demo/automation/campaigns/program-1',
      ),
    );
    expect(world.server.programs).toEqual([
      {
        agentStrategyIds: ['agent-one'],
        brandId: 'brand-one',
        brief: undefined,
        creditsAllocated: 250,
        endDate: undefined,
        id: 'program-1',
        label: 'Launch Plan',
        startDate: '2026-08-20',
        status: 'draft',
      },
    ]);
    expect(otherView()).toHaveTextContent('Launch Plan');
  });

  it('keeps what was typed when a template is picked afterwards', async () => {
    const user = userEvent.setup();
    openPage();
    await user.type(screen.getByLabelText(/Program Label/), 'Launch Plan');

    await user.click(
      screen.getByRole('radio', { name: /Creator Studio team/ }),
    );

    expect(screen.getByLabelText(/Program Label/)).toHaveValue('Launch Plan');
    expect(screen.getByLabelText(/Brief/)).toHaveValue(
      getAgentProgramTemplate('creator-studio')?.description,
    );
  });

  it('creates one Program from an impatient double click', async () => {
    const user = userEvent.setup();
    let showList: () => void = () => undefined;
    openPage(`${NEW_PROGRAM}?template=creator-studio`);
    await existingAgent();
    setStartDate();
    world.server.listGate = new Promise((resolve) => {
      showList = resolve;
    });

    const button = createButton();
    await user.dblClick(button);
    await waitFor(() => expect(world.server.programs).toHaveLength(1));
    expect(button).toBeDisabled();

    showList();
    await waitFor(() => expect(window.location.pathname).not.toBe(NEW_PROGRAM));
    expect(world.server.programs).toHaveLength(1);
  });

  it('stays on the filled-in form when the Program cannot be created', async () => {
    const user = userEvent.setup();
    world.server.failure = new Error('offline');
    openPage(`${NEW_PROGRAM}?template=creator-studio`);
    setStartDate();

    await user.click(createButton());

    await waitFor(() =>
      expect(world.messages).toEqual([['error', 'Failed to create Program']]),
    );
    expect(window.location.pathname).toBe(NEW_PROGRAM);
    expect(screen.getByLabelText(/Start Date/)).toHaveValue('2026-08-20');
    expect(createButton()).toBeEnabled();
  });
});
