/** Public links select a known template. Workspace scope comes from the signed-in route. */
export type CameraWorkflow = 'fashion-camera-loop' | 'camera-motion-test';
export type CameraSource = 'vincentshipsit' | 'shop' | 'genfeed';

export function cameraWorkflow(value: string | null): CameraWorkflow | null {
  return value === 'fashion-camera-loop' || value === 'camera-motion-test'
    ? value
    : null;
}

export function cameraSource(value: unknown): CameraSource {
  return value === 'vincentshipsit' || value === 'shop' ? value : 'genfeed';
}

export function cameraWorkflowQuery(
  template: CameraWorkflow,
  source: CameraSource,
): string {
  return new URLSearchParams({
    template,
    utm_campaign: 'fashion-camera-loop',
    utm_source: source,
    utm_medium: source === 'vincentshipsit' ? 'video' : 'referral',
    utm_content: template,
  }).toString();
}
