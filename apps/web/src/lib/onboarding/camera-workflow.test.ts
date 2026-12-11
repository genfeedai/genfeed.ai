import { describe, expect, it, vi } from 'vitest';
import {
  cameraDestination,
  rememberCameraWorkflow,
  takeCameraWorkflow,
} from './camera-workflow';

describe('camera workflow signup handoff', () => {
  it('restores a bounded template and campaign only for the same member, once', () => {
    rememberCameraWorkflow(
      'one',
      new URLSearchParams(
        'template=camera-motion-test&utm_source=vincentshipsit&org=other&callbackUrl=//outside.invalid',
      ),
    );
    expect(takeCameraWorkflow('two')).toBeNull();
    expect(takeCameraWorkflow('one')).toBe(
      '/automation/workflows/templates?template=camera-motion-test&utm_campaign=fashion-camera-loop&utm_source=vincentshipsit&utm_medium=video&utm_content=camera-motion-test',
    );
    expect(takeCameraWorkflow('one')).toBeNull();
  });
  it('never restores an arbitrary template or external route from a query or storage', () => {
    expect(
      cameraDestination(new URLSearchParams('template=//outside.invalid')),
    ).toBeNull();
    sessionStorage.setItem('camera-workflow:one', 'https://outside.invalid');
    expect(takeCameraWorkflow('one')).toBeNull();
  });
  it('lets onboarding finish if the browser blocks storage', () => {
    vi.stubGlobal('sessionStorage', undefined);
    try {
      rememberCameraWorkflow(
        'one',
        new URLSearchParams('template=fashion-camera-loop'),
      );
      expect(takeCameraWorkflow('one')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
