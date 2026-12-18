import { render, screen } from '@testing-library/react';
import { use } from 'react';
import { describe, expect, it, vi } from 'vitest';
import StudioPlaygroundPage from './page';

const neverReady = vi.hoisted(() => new Promise<never>(() => {}));

vi.mock('@/features/studio/playground/StudioPlaygroundWorkspace', () => ({
  default: function Workspace() {
    return use(neverReady);
  },
}));

describe('StudioPlaygroundPage', () => {
  it('shows the gallery placeholder while the workspace is not ready', () => {
    render(<StudioPlaygroundPage />);

    expect(screen.getByTestId('studio-results-skeleton')).toBeVisible();
  });
});
