import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  cameraSource,
  cameraWorkflow,
  cameraWorkflowQuery,
} from '@genfeedai/contracts/constants/camera-workflow.constant';

export function cameraDestination(
  params: Pick<URLSearchParams, 'get'> | null,
): string | null {
  if (!params) return null;
  const template = cameraWorkflow(params.get('template'));
  return template
    ? `${APP_ROUTES.AUTOMATION.WORKFLOWS_TEMPLATES}?${cameraWorkflowQuery(template, cameraSource(params.get('utm_source')))}`
    : null;
}

// A welcome flow can take several pages. Keep only the allowlisted query in
// this tab for this user, and rebuild the internal path when leaving it.
export function rememberCameraWorkflow(
  userId: string,
  params: URLSearchParams,
) {
  const path = cameraDestination(params);
  if (!path) return;
  try {
    sessionStorage.setItem(`camera-workflow:${userId}`, path.split('?')[1]);
  } catch {
    // Storage can be disabled. Continue through the normal welcome flow.
  }
}

export function takeCameraWorkflow(userId?: string): string | null {
  if (!userId) return null;
  const key = `camera-workflow:${userId}`;
  try {
    const query = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return cameraDestination(new URLSearchParams(query ?? ''));
  } catch {
    return null;
  }
}
