import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAgentExternalRuntimeKey } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  DesktopCreativeDecisionStatus,
  DesktopRemoteSessionScope,
  IDesktopContentSpecialistDefinition,
  IDesktopCreativeDecisionAnswerRequest,
  IDesktopCreativeDecisionItem,
  IDesktopLocalDelegateTaskRequest,
  IDesktopLocalDelegationRecord,
  IDesktopStudioStatus,
} from '@genfeedai/contracts/desktop';
import { isContentSpecialistRole } from './content-specialist-roster';
import {
  DECISION_ANSWER_PATH_PATTERN,
  DECISION_WITHDRAW_PATH_PATTERN,
  DELEGATION_CANCEL_PATH_PATTERN,
  isDecisionStatus,
  parseJsonObject,
  writeJson,
} from './local-control-plane.http';

export interface StudioApiRouteContext {
  answerDecision: (
    input: IDesktopCreativeDecisionAnswerRequest,
  ) => IDesktopCreativeDecisionItem | null;
  authorizeApiRequest: (
    request: IncomingMessage,
    requiredScope: DesktopRemoteSessionScope,
  ) => boolean;
  cancelDelegation: (
    delegationId: string,
  ) => IDesktopLocalDelegationRecord | null;
  delegateTask: (
    input: IDesktopLocalDelegateTaskRequest,
  ) => IDesktopLocalDelegationRecord;
  getStatus: () => IDesktopStudioStatus | null;
  listDecisions: (
    status?: DesktopCreativeDecisionStatus,
  ) => IDesktopCreativeDecisionItem[];
  listDelegations: (parentThreadId?: string) => IDesktopLocalDelegationRecord[];
  listSpecialists: () => IDesktopContentSpecialistDefinition[];
  readAuthorizedBody: (
    request: IncomingMessage,
    response: ServerResponse,
    requiredScope: DesktopRemoteSessionScope,
  ) => Promise<string | null>;
  withdrawDecision: (
    decisionId: string,
    reason?: string,
  ) => IDesktopCreativeDecisionItem | null;
}

export async function serveStudioApiRequest(
  context: StudioApiRouteContext,
  method: string,
  parsedUrl: URL,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const pathname = parsedUrl.pathname;

  if (pathname === '/v1/studio/status' && method === 'GET') {
    if (!context.authorizeApiRequest(request, 'studio:read')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    writeJson(response, 200, { status: context.getStatus() });
    return;
  }

  if (pathname === '/v1/studio/specialists' && method === 'GET') {
    if (!context.authorizeApiRequest(request, 'studio:read')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    writeJson(response, 200, { specialists: context.listSpecialists() });
    return;
  }

  if (pathname.startsWith('/v1/studio/delegations')) {
    await serveStudioDelegationsRequest(
      context,
      method,
      parsedUrl,
      request,
      response,
    );
    return;
  }

  if (pathname.startsWith('/v1/studio/decisions')) {
    await serveStudioDecisionsRequest(
      context,
      method,
      parsedUrl,
      request,
      response,
    );
    return;
  }

  writeJson(response, 404, { error: 'Not found.' });
}

async function serveStudioDelegationsRequest(
  context: StudioApiRouteContext,
  method: string,
  parsedUrl: URL,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const pathname = parsedUrl.pathname;
  if (pathname === '/v1/studio/delegations') {
    if (method === 'GET') {
      if (!context.authorizeApiRequest(request, 'studio:read')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      const parentThreadId =
        parsedUrl.searchParams.get('parentThreadId') ?? undefined;
      writeJson(response, 200, {
        delegations: context.listDelegations(parentThreadId),
      });
      return;
    }
    if (method === 'POST') {
      if (!context.authorizeApiRequest(request, 'studio:operate')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      const delegationBody = await context.readAuthorizedBody(
        request,
        response,
        'studio:operate',
      );
      if (delegationBody === null) {
        return;
      }
      const body = parseJsonObject(delegationBody);
      if (
        !body ||
        !isContentSpecialistRole(body.role) ||
        typeof body.parentThreadId !== 'string' ||
        typeof body.title !== 'string' ||
        typeof body.brief !== 'string'
      ) {
        writeJson(response, 400, { error: 'Invalid delegation payload.' });
        return;
      }
      const optStr = (value: unknown) =>
        typeof value === 'string' ? value : undefined;
      let delegation: IDesktopLocalDelegationRecord;
      try {
        delegation = context.delegateTask({
          brandId: optStr(body.brandId),
          brief: body.brief,
          childThreadId: optStr(body.childThreadId),
          model: optStr(body.model),
          parentThreadId: body.parentThreadId,
          role: body.role,
          runtimeKey: isAgentExternalRuntimeKey(body.runtimeKey)
            ? body.runtimeKey
            : undefined,
          title: body.title,
          workflowSlug: optStr(body.workflowSlug),
          workspaceFolder: optStr(body.workspaceFolder),
        });
      } catch (error) {
        writeJson(response, 400, {
          error: error instanceof Error ? error.message : 'Invalid delegation.',
        });
        return;
      }
      writeJson(response, 201, { delegation });
      return;
    }
    writeJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const cancelMatch = DELEGATION_CANCEL_PATH_PATTERN.exec(pathname);
  if (cancelMatch?.[1] && method === 'POST') {
    if (!context.authorizeApiRequest(request, 'studio:operate')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    const cancelled = context.cancelDelegation(
      decodeURIComponent(cancelMatch[1]),
    );
    if (!cancelled) {
      writeJson(response, 404, { error: 'Delegation not found.' });
      return;
    }
    writeJson(response, 200, { delegation: cancelled });
    return;
  }

  writeJson(response, 404, { error: 'Not found.' });
}

async function serveStudioDecisionsRequest(
  context: StudioApiRouteContext,
  method: string,
  parsedUrl: URL,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const pathname = parsedUrl.pathname;
  if (pathname === '/v1/studio/decisions' && method === 'GET') {
    if (!context.authorizeApiRequest(request, 'studio:read')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    const statusParam = parsedUrl.searchParams.get('status');
    const decisions = context.listDecisions(
      isDecisionStatus(statusParam) ? statusParam : undefined,
    );
    writeJson(response, 200, { decisions });
    return;
  }

  const answerMatch = DECISION_ANSWER_PATH_PATTERN.exec(pathname);
  if (answerMatch?.[1] && method === 'POST') {
    if (!context.authorizeApiRequest(request, 'studio:decide')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    const answerBody = await context.readAuthorizedBody(
      request,
      response,
      'studio:decide',
    );
    if (answerBody === null) {
      return;
    }
    const body = parseJsonObject(answerBody);
    if (!body || typeof body.optionId !== 'string') {
      writeJson(response, 400, { error: '`optionId` is required.' });
      return;
    }
    try {
      const answered = context.answerDecision({
        decisionId: decodeURIComponent(answerMatch[1]),
        optionId: body.optionId,
        ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
      });
      if (!answered) {
        writeJson(response, 404, { error: 'Pending decision not found.' });
        return;
      }
      writeJson(response, 200, { decision: answered });
    } catch (error) {
      writeJson(response, 400, {
        error:
          error instanceof Error ? error.message : 'Invalid decision answer.',
      });
    }
    return;
  }

  const withdrawMatch = DECISION_WITHDRAW_PATH_PATTERN.exec(pathname);
  if (withdrawMatch?.[1] && method === 'POST') {
    if (!context.authorizeApiRequest(request, 'studio:decide')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    const withdrawBody = await context.readAuthorizedBody(
      request,
      response,
      'studio:decide',
    );
    if (withdrawBody === null) {
      return;
    }
    const body = parseJsonObject(withdrawBody) ?? {};
    const withdrawn = context.withdrawDecision(
      decodeURIComponent(withdrawMatch[1]),
      typeof body.reason === 'string' ? body.reason : undefined,
    );
    if (!withdrawn) {
      writeJson(response, 404, { error: 'Pending decision not found.' });
      return;
    }
    writeJson(response, 200, { decision: withdrawn });
    return;
  }

  writeJson(response, 404, { error: 'Not found.' });
}
