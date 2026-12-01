import { orgPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { playwrightApiOrigin } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { chooseFilterOption } from '../../utils/filter-menu';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

type TaskCreatePayload = {
  description?: string;
  priority?: string;
  title?: string;
};

type TaskCommentPayload = {
  body?: string;
  mentionedUserIds?: string[];
};

type TaskCommentFixture = Record<
  string,
  string | boolean | Array<string | { id: string; name: string }> | undefined
>;

/** The teammate the comment composer offers for an `@`. */
const MENTIONABLE_MEMBER = {
  firstName: 'Marco',
  lastName: 'Rossi',
  userId: 'user-marco-e2e',
} as const;

const TASK_ONE = {
  assigneeAgentId: 'agent-qa-1',
  assigneeUserId: undefined,
  checkedOutAt: '2026-03-31T08:30:00.000Z',
  checkoutAgentId: 'agent-qa-1',
  checkoutRunId: 'run-101',
  createdAt: '2026-03-31T08:00:00.000Z',
  description:
    'The task orchestration timeline drops the last heartbeat update for long-running agents.',
  goalId: 'goal-content-os',
  id: 'task-101',
  identifier: 'GEN-101',
  isDeleted: false,
  organization: 'mock-org-id-e2e-test',
  parentId: undefined,
  priority: 'high',
  projectId: 'project-cloud',
  status: 'todo',
  taskNumber: 101,
  title: 'Regression in task orchestration',
  updatedAt: '2026-03-31T10:30:00.000Z',
} as const;

const TASK_TWO = {
  assigneeAgentId: undefined,
  assigneeUserId: 'local-board',
  checkedOutAt: undefined,
  checkoutAgentId: undefined,
  checkoutRunId: undefined,
  createdAt: '2026-03-30T09:15:00.000Z',
  description:
    'CSV exports fail whenever the analytics filter includes date presets.',
  goalId: 'goal-content-os',
  id: 'task-102',
  identifier: 'GEN-102',
  isDeleted: false,
  organization: 'mock-org-id-e2e-test',
  parentId: undefined,
  priority: 'medium',
  projectId: 'project-cloud',
  status: 'blocked',
  taskNumber: 102,
  title: 'Analytics export is failing',
  updatedAt: '2026-03-31T09:45:00.000Z',
} as const;

const CHILD_TASK = {
  assigneeAgentId: 'agent-frontend-1',
  assigneeUserId: undefined,
  checkedOutAt: undefined,
  checkoutAgentId: undefined,
  checkoutRunId: undefined,
  createdAt: '2026-03-31T09:00:00.000Z',
  description: 'Add a visible stale-state notice to the timeline card.',
  goalId: 'goal-content-os',
  id: 'task-103',
  identifier: 'GEN-103',
  isDeleted: false,
  organization: 'mock-org-id-e2e-test',
  parentId: 'task-101',
  priority: 'low',
  projectId: 'project-cloud',
  status: 'in_progress',
  taskNumber: 103,
  title: 'Add stale-state badge to timeline cards',
  updatedAt: '2026-03-31T11:00:00.000Z',
} as const;

const INITIAL_COMMENTS = [
  {
    authorAgentId: undefined,
    authorUserId: 'local-board',
    body: 'Timeline audit reproduced the missing update after a 30 minute run.',
    createdAt: '2026-03-31T08:10:00.000Z',
    id: 'comment-1',
    isDeleted: false,
    organization: 'mock-org-id-e2e-test',
    task: 'task-101',
    updatedAt: '2026-03-31T08:10:00.000Z',
  },
  {
    authorAgentId: 'agent-backend-1',
    authorUserId: undefined,
    body: 'Backend queue timings look correct. The UI cache is the likely source.',
    createdAt: '2026-03-31T08:35:00.000Z',
    id: 'comment-2',
    isDeleted: false,
    organization: 'mock-org-id-e2e-test',
    task: 'task-101',
    updatedAt: '2026-03-31T08:35:00.000Z',
  },
  {
    authorAgentId: undefined,
    authorUserId: 'local-board',
    body: 'Prioritize a regression test before patching the timeline state.',
    createdAt: '2026-03-31T09:05:00.000Z',
    id: 'comment-3',
    isDeleted: false,
    organization: 'mock-org-id-e2e-test',
    task: 'task-101',
    updatedAt: '2026-03-31T09:05:00.000Z',
  },
  {
    authorAgentId: 'agent-qa-1',
    authorUserId: undefined,
    body: 'QA confirmed the task only appears once cached runs exceed the page size.',
    createdAt: '2026-03-31T09:30:00.000Z',
    id: 'comment-4',
    isDeleted: false,
    organization: 'mock-org-id-e2e-test',
    task: 'task-101',
    updatedAt: '2026-03-31T09:30:00.000Z',
  },
] as const;

function serializeTask(task: Record<string, string | boolean | undefined>) {
  const { id, ...attributes } = task;

  return {
    attributes,
    id,
    type: 'tasks',
  };
}

function serializeComment(comment: TaskCommentFixture) {
  const { id, ...attributes } = comment;

  return {
    attributes,
    id,
    type: 'task-comments',
  };
}

function buildTaskDocument(task: Record<string, string | boolean | undefined>) {
  return {
    data: serializeTask(task),
  };
}

function buildTaskCollection(
  tasks: Array<Record<string, string | boolean | undefined>>,
) {
  return {
    data: tasks.map((task) => serializeTask(task)),
    meta: {
      page: 1,
      pageSize: tasks.length,
      totalCount: tasks.length,
    },
  };
}

function buildCommentDocument(comment: TaskCommentFixture) {
  return {
    data: serializeComment(comment),
  };
}

function buildCommentCollection(comments: TaskCommentFixture[]) {
  return {
    data: comments.map((comment) => serializeComment(comment)),
    meta: {
      page: 1,
      pageSize: comments.length,
      totalCount: comments.length,
    },
  };
}

async function routeTaskApi(
  page: Page,
  suffix: string,
  handler: (route: Route) => Promise<void>,
) {
  await page.route(`**/api.genfeed.ai/**${suffix}`, handler);
  await page.route(`${playwrightApiOrigin}/**${suffix}`, handler);
}

async function mockTasksArea(page: Page) {
  let tasks = [TASK_ONE, TASK_TWO].map((task) => ({ ...task }));
  let comments: TaskCommentFixture[] = INITIAL_COMMENTS.map((comment) => ({
    ...comment,
  }));

  // The organization roster the comment composer lists after an `@`.
  await page.route(/\/members(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      body: JSON.stringify({
        data: [
          {
            attributes: {
              isActive: true,
              isDeleted: false,
              role: 'Editor',
              userId: MENTIONABLE_MEMBER.userId,
            },
            id: `member-${MENTIONABLE_MEMBER.userId}`,
            relationships: {
              user: { data: { id: MENTIONABLE_MEMBER.userId, type: 'user' } },
            },
            type: 'member',
          },
        ],
        included: [
          {
            attributes: {
              firstName: MENTIONABLE_MEMBER.firstName,
              lastName: MENTIONABLE_MEMBER.lastName,
            },
            id: MENTIONABLE_MEMBER.userId,
            type: 'user',
          },
        ],
        meta: { page: 1, pageSize: 1, totalCount: 1 },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeTaskApi(page, '/tasks*', async (route) => {
    const request = route.request();

    if (request.method() === 'GET') {
      const status = new URL(request.url()).searchParams.get('status');
      const filteredTasks = status
        ? tasks.filter((task) => task.status === status)
        : tasks;

      await route.fulfill({
        body: JSON.stringify(buildTaskCollection(filteredTasks)),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }

    if (request.method() === 'POST') {
      const payload =
        (request.postDataJSON() as TaskCreatePayload | null) ?? {};
      const createdTask = {
        assigneeAgentId: undefined,
        assigneeUserId: undefined,
        checkedOutAt: undefined,
        checkoutAgentId: undefined,
        checkoutRunId: undefined,
        createdAt: '2026-04-01T10:00:00.000Z',
        description: payload.description,
        goalId: 'goal-content-os',
        id: 'task-104',
        identifier: 'GEN-104',
        isDeleted: false,
        organization: 'mock-org-id-e2e-test',
        parentId: undefined,
        priority:
          payload.priority === 'critical' ||
          payload.priority === 'high' ||
          payload.priority === 'low' ||
          payload.priority === 'medium'
            ? payload.priority
            : 'medium',
        projectId: 'project-cloud',
        status: 'todo',
        taskNumber: 104,
        title: payload.title ?? 'Untitled task',
        updatedAt: '2026-04-01T10:00:00.000Z',
      };

      tasks = [createdTask, ...tasks];

      await route.fulfill({
        body: JSON.stringify(buildTaskDocument(createdTask)),
        contentType: 'application/json',
        status: 201,
      });
      return;
    }

    await route.continue();
  });

  await routeTaskApi(page, '/tasks/by-identifier/GEN-101', async (route) => {
    await route.fulfill({
      body: JSON.stringify(buildTaskDocument(tasks[0] ?? TASK_ONE)),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeTaskApi(page, '/tasks/task-101/children*', async (route) => {
    await route.fulfill({
      body: JSON.stringify(buildTaskCollection([{ ...CHILD_TASK }])),
      contentType: 'application/json',
      status: 200,
    });
  });

  await routeTaskApi(page, '/tasks/task-101/comments*', async (route) => {
    const request = route.request();

    if (request.method() === 'GET') {
      await route.fulfill({
        body: JSON.stringify(buildCommentCollection(comments)),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }

    if (request.method() === 'POST') {
      const payload =
        (request.postDataJSON() as TaskCommentPayload | null) ?? {};
      const newComment = {
        authorAgentId: undefined,
        authorUserId: 'mock-user-id-e2e-test',
        body: payload.body ?? '',
        createdAt: '2026-04-01T10:15:00.000Z',
        id: `comment-${comments.length + 1}`,
        isDeleted: false,
        mentionedUserIds: payload.mentionedUserIds ?? [],
        mentions: (payload.mentionedUserIds ?? []).map((id) => ({
          id,
          name: `${MENTIONABLE_MEMBER.firstName} ${MENTIONABLE_MEMBER.lastName}`,
        })),
        organization: 'mock-org-id-e2e-test',
        task: 'task-101',
        updatedAt: '2026-04-01T10:15:00.000Z',
      };

      comments = [...comments, newComment];

      await route.fulfill({
        body: JSON.stringify(buildCommentDocument(newComment)),
        contentType: 'application/json',
        status: 201,
      });
      return;
    }

    await route.continue();
  });

  await routeTaskApi(page, '/tasks/task-101', async (route) => {
    const request = route.request();

    if (request.method() === 'PATCH') {
      const payload =
        (request.postDataJSON() as Record<string, string> | null) ?? {};
      const updatedTask = {
        ...(tasks.find((task) => task.id === 'task-101') ?? TASK_ONE),
        status: payload.status ?? 'todo',
        updatedAt: '2026-04-01T10:10:00.000Z',
      };

      tasks = tasks.map((task) =>
        task.id === updatedTask.id ? updatedTask : task,
      );

      await route.fulfill({
        body: JSON.stringify(buildTaskDocument(updatedTask)),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }

    await route.continue();
  });
}

/**
 * The task list is a table: the task title is a link to the detail page and
 * clicking the rest of the row opens the right sidebar (`?taskId=`). Rows do
 * not expose a button, so locate them by their row role.
 */
function taskRow(page: Page, title: string) {
  return page.getByRole('row', { name: new RegExp(title) });
}

function taskTitleLink(page: Page, title: string) {
  return taskRow(page, title).getByRole('link', { name: new RegExp(title) });
}

/**
 * Click the row's cell padding, not the title link or a status/priority
 * select, so the click is handled by the row itself and opens the sidebar.
 */
async function openTaskInspector(page: Page, title: string): Promise<void> {
  await taskRow(page, title)
    .locator('td')
    .first()
    .click({ position: { x: 4, y: 4 } });
}

test.describe('Tasks', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockTasksArea(authenticatedPage);
  });

  test('loads the tasks list, filters it, and opens the task overlay', async ({
    authenticatedPage,
  }) => {
    // Org-scoped: the workspace shell resolves which surface (and therefore
    // which inspector adapter) is active from the client-side pathname
    // itself (`resolveWorkspaceShellRoute` in workspace-shell-registry.ts),
    // which only recognizes the `/:orgSlug/~/workspace/tasks` shape. The bare
    // path still server-renders the same page, but the client never treats
    // the tasks surface as "effective," so selecting a row never opens the
    // inspector rail.
    const tasksUrl = orgPath(APP_ROUTES.WORKSPACE.TASKS);
    await authenticatedPage.goto(tasksUrl, { waitUntil: 'domcontentloaded' });
    await assertNoErrorBoundaryFallback(authenticatedPage, tasksUrl);

    await expect(
      authenticatedPage.getByRole('heading', { name: 'Tasks' }),
    ).toBeVisible();
    // Rows render the task's title as a link to the detail page, not its
    // identifier — the identifier only shows in that link's href, on the
    // standalone detail page and in the inspector's "Open full page" link.
    await expect(
      taskTitleLink(authenticatedPage, 'Regression in task orchestration'),
    ).toHaveAttribute('href', `${orgPath(APP_ROUTES.WORKSPACE.TASKS)}/GEN-101`);
    await expect(
      taskTitleLink(authenticatedPage, 'Analytics export is failing'),
    ).toBeVisible();

    // The status filter is a facet of the shared Filters menu, which sits
    // inside the search field next to the title rather than in the toolbar
    // actions. The menu is the only Filters button on the page, so it never
    // collides with the per-row status/priority selects.
    const chooseStatus = async (name: RegExp) => {
      await chooseFilterOption(authenticatedPage, 'Status', name);
    };
    await chooseStatus(/^Blocked/);

    await expect(
      taskTitleLink(authenticatedPage, 'Analytics export is failing'),
    ).toBeVisible();
    await expect(
      taskTitleLink(authenticatedPage, 'Regression in task orchestration'),
    ).toHaveCount(0);

    await chooseStatus(/^All Statuses/);
    // Clicking the row (not the title link, which opens the detail page)
    // selects the task.
    await openTaskInspector(
      authenticatedPage,
      'Regression in task orchestration',
    );

    await expect(authenticatedPage).toHaveURL(/[?&]taskId=task-101(&|$)/);

    // Selecting a row projects the task into the workspace inspector rail
    // (same pattern as the library's asset inspector) — not a modal dialog.
    const inspector = authenticatedPage.getByTestId('workspace-task-inspector');
    await expect(inspector).toBeVisible();
    await expect(
      inspector.getByText('Regression in task orchestration'),
    ).toBeVisible();
    await expect(inspector.getByText(/comments \(4\)/i)).toBeVisible();
    await expect(
      inspector.getByRole('link', { name: 'Open full page' }),
    ).toHaveAttribute('href', `${orgPath(APP_ROUTES.WORKSPACE.TASKS)}/GEN-101`);
  });

  test('creates a new task from the list view', async ({
    authenticatedPage,
  }) => {
    const tasksUrl = orgPath(APP_ROUTES.WORKSPACE.TASKS);
    await authenticatedPage.goto(tasksUrl, { waitUntil: 'domcontentloaded' });
    await assertNoErrorBoundaryFallback(authenticatedPage, tasksUrl);

    // Scoped: the app rail also exposes a global "New Task" shortcut
    // (`sidebar-primary-action`) with the same accessible name.
    const toolbar = authenticatedPage.getByTestId('container-header-actions');
    await toolbar.getByRole('button', { name: 'New Task' }).click();
    const dialog = authenticatedPage.getByRole('dialog');
    await expect(
      dialog.getByRole('heading', { name: 'Create Task' }),
    ).toBeVisible();

    await dialog
      .getByPlaceholder('Task title')
      .fill('Add failing coverage for task dashboards');
    await dialog
      .getByPlaceholder('Optional description')
      .fill('We need one targeted Playwright spec for the tasks area.');
    // Priority is a `@ui/primitives/select` (Radix) too — its listbox renders
    // through a portal, outside the dialog's own DOM subtree.
    await dialog.getByRole('combobox').click();
    await authenticatedPage.getByRole('option', { name: 'Critical' }).click();
    await dialog.getByRole('button', { name: 'Create Task' }).click();

    // The created row shows its title only, same as the seeded rows above —
    // the identifier never renders in the list.
    await expect(
      taskTitleLink(
        authenticatedPage,
        'Add failing coverage for task dashboards',
      ),
    ).toBeVisible();
  });

  test('loads the task detail page and supports status plus comment updates', async ({
    authenticatedPage,
  }) => {
    const taskRoute = orgPath(`${APP_ROUTES.WORKSPACE.TASKS}/GEN-101`);
    await authenticatedPage.goto(taskRoute, {
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, taskRoute);

    expect(new URL(authenticatedPage.url()).pathname).toBe(taskRoute);
    // The task title is the page's single level-one heading (Container
    // chrome, screen-reader-only while the shell breadcrumb carries visible
    // page identity) and the visible level-two heading of the task header.
    await expect(
      authenticatedPage.getByRole('heading', {
        level: 1,
        name: 'Regression in task orchestration',
      }),
    ).toHaveCount(1);
    await expect(
      authenticatedPage.getByRole('heading', {
        level: 2,
        name: 'Regression in task orchestration',
      }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Add stale-state badge to timeline cards'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'In Progress' }),
    ).toBeVisible();

    await authenticatedPage
      .getByRole('button', { name: 'In Progress' })
      .click();
    await expect(
      authenticatedPage.getByRole('button', { name: 'In Review' }),
    ).toBeVisible();

    // The comment bar is the shared composer: type, pick a teammate after
    // an `@`, and post with the Comment button.
    const composer = authenticatedPage.getByRole('textbox', {
      name: 'Write a comment',
    });
    await expect(
      authenticatedPage.getByRole('button', { name: 'Comment' }),
    ).toBeDisabled();
    await composer.click();
    await authenticatedPage.keyboard.type('@Mar');
    await authenticatedPage
      .getByRole('button', { name: /Marco Rossi/ })
      .click();
    await authenticatedPage.keyboard.type(
      'added an E2E regression path for the tasks area.',
    );

    const [commentRequest] = await Promise.all([
      authenticatedPage.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          request.url().includes('/tasks/task-101/comments'),
      ),
      authenticatedPage.getByRole('button', { name: 'Comment' }).click(),
    ]);
    expect(commentRequest.postDataJSON()).toMatchObject({
      body: '@Marco Rossi added an E2E regression path for the tasks area.',
      mentionedUserIds: [MENTIONABLE_MEMBER.userId],
    });

    await expect(
      authenticatedPage.getByText(
        'added an E2E regression path for the tasks area.',
      ),
    ).toBeVisible();
    await expect(authenticatedPage.getByText('@Marco Rossi')).toBeVisible();
    await expect(composer).toBeEmpty();
  });

  test('following "Back to issues" from the detail page still activates the inspector', async ({
    authenticatedPage,
  }) => {
    // Root-cause regression coverage for #5397: `issue-detail.tsx`'s back
    // link used to build a bare `APP_ROUTES.WORKSPACE.TASKS` href. The
    // workspace-shell registry only recognizes the scoped
    // `/:orgSlug/~/workspace/tasks` pathname (`resolveWorkspaceShellRoute`),
    // so following that link left a real user on a pathname where selecting
    // a row would never open the inspector rail. The fix scopes the link via
    // `useOrgUrl()`'s `href()` — this proves the round trip through the
    // product's own link, not just a direct navigation to the scoped route.
    const detailRoute = orgPath(`${APP_ROUTES.WORKSPACE.TASKS}/GEN-101`);
    await authenticatedPage.goto(detailRoute, {
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, detailRoute);

    await authenticatedPage
      .getByRole('link', { name: 'Back to issues' })
      .click();

    const tasksUrl = orgPath(APP_ROUTES.WORKSPACE.TASKS);
    await expect(authenticatedPage).toHaveURL(new RegExp(`${tasksUrl}$`));
    await assertNoErrorBoundaryFallback(authenticatedPage, tasksUrl);

    await openTaskInspector(
      authenticatedPage,
      'Regression in task orchestration',
    );
    await expect(authenticatedPage).toHaveURL(/[?&]taskId=task-101(&|$)/);

    const inspector = authenticatedPage.getByTestId('workspace-task-inspector');
    await expect(inspector).toBeVisible();
    await expect(
      inspector.getByText('Regression in task orchestration'),
    ).toBeVisible();
  });
});

test.describe('Tasks — Unauthenticated Access', () => {
  test('redirects unauthenticated users from the tasks list', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.WORKSPACE.TASKS, {
      timeout: 30000,
      waitUntil: 'domcontentloaded',
    });

    try {
      await unauthenticatedPage.waitForURL(/\/sign-in|\/login/, {
        timeout: 5000,
      });
      expect(unauthenticatedPage.url()).toMatch(/\/sign-in|\/login/);
      await assertNoErrorBoundaryFallback(
        unauthenticatedPage,
        unauthenticatedPage.url(),
      );
      return;
    } catch {
      // Local keyless dev mode intentionally skips auth enforcement.
    }

    expect(new URL(unauthenticatedPage.url()).pathname).toBe(
      APP_ROUTES.WORKSPACE.TASKS,
    );
    await assertNoErrorBoundaryFallback(
      unauthenticatedPage,
      APP_ROUTES.WORKSPACE.TASKS,
    );
  });
});
