import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { WorkflowRunPanel } from './WorkflowRunPanel';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

type Run = {
  options: { saveDefaults: boolean };
  values: Record<string, unknown>;
};

/** An `onRun` that keeps what the panel ran with, so tests read the result. */
function recordRuns() {
  const runs: Run[] = [];
  return {
    onRun: (
      values: Record<string, unknown>,
      options: { saveDefaults: boolean },
    ) => {
      runs.push({ options, values });
    },
    runs,
  };
}

function renderInSidebar(panel: ReactNode) {
  return render(panel, {
    wrapper: ({ children }) => (
      <ContextSidebarProvider>
        <ContextSidebarOutlet testId="context-sidebar" />
        {children}
      </ContextSidebarProvider>
    ),
  });
}

describe('WorkflowRunPanel', () => {
  it('asks for the run inputs in the context sidebar, not in its own column', () => {
    renderInSidebar(
      <WorkflowRunPanel
        inputVariables={[{ key: 'script', label: 'Script', type: 'text' }]}
        isRunning={false}
        onClose={vi.fn()}
        onRun={vi.fn()}
      />,
    );

    const sidebar = within(screen.getByTestId('context-sidebar'));
    expect(sidebar.getByLabelText('Script')).toBeInTheDocument();
    expect(sidebar.getByRole('button', { name: 'Run' })).toBeInTheDocument();
  });

  it('keeps entered values when a save echoes the same fields before launch fails', () => {
    const panel = (isRunning: boolean) => (
      <WorkflowRunPanel
        inputVariables={[{ key: 'script', label: 'Script', type: 'text' }]}
        isRunning={isRunning}
        onClose={vi.fn()}
        onRun={vi.fn()}
      />
    );
    const { rerender } = renderInSidebar(panel(false));
    fireEvent.change(screen.getByLabelText('Script'), {
      target: { value: 'One brief' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    rerender(panel(true));
    rerender(panel(false));
    expect(screen.getByLabelText('Script')).toHaveValue('One brief');
  });

  it("runs a workflow that declares a brand input without asking for the brand's ID", async () => {
    const { onRun, runs } = recordRuns();
    renderInSidebar(
      <WorkflowRunPanel
        inputVariables={[
          { key: 'brandId', label: 'Brand ID', required: true, type: 'text' },
          {
            defaultValue: 'Launch',
            key: 'topic',
            label: 'Topic',
            type: 'text',
          },
        ]}
        isRunning={false}
        onClose={vi.fn()}
        onRun={onRun}
      />,
    );

    expect(screen.queryByLabelText(/Brand ID/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() =>
      expect(runs.map(({ values }) => values)).toEqual([{ topic: 'Launch' }]),
    );
  });

  it('shows a list input as text and runs with a list', async () => {
    const { onRun, runs } = recordRuns();
    renderInSidebar(
      <WorkflowRunPanel
        inputVariables={[
          {
            defaultValue: ['tiktok', 'youtube'],
            key: 'platforms',
            label: 'Platforms',
            required: true,
            type: 'select',
          },
        ]}
        isRunning={false}
        onClose={vi.fn()}
        onRun={onRun}
      />,
    );

    const field = screen.getByLabelText(/Platforms/);
    expect(field).toHaveValue('tiktok, youtube');
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    fireEvent.change(field, { target: { value: 'instagram, twitter,' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));

    await waitFor(() =>
      expect(runs.map(({ values }) => values)).toEqual([
        { platforms: ['tiktok', 'youtube'] },
        { platforms: ['instagram', 'twitter'] },
      ]),
    );
  });

  it('associates one visible label with a boolean input and submits its value', async () => {
    const { onRun, runs } = recordRuns();

    renderInSidebar(
      <WorkflowRunPanel
        inputVariables={[
          {
            key: 'includeWatermark',
            label: 'Include watermark',
            type: 'boolean',
          },
        ]}
        isRunning={false}
        onClose={vi.fn()}
        onRun={onRun}
      />,
    );

    const checkbox = screen.getByRole('checkbox', {
      name: 'Include watermark',
    });
    expect(screen.getAllByText('Include watermark')).toHaveLength(1);

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));

    await waitFor(() =>
      expect(runs).toEqual([
        {
          options: { saveDefaults: false },
          values: { includeWatermark: true },
        },
      ]),
    );
  });

  it('runs only once every required input has a value', async () => {
    const { onRun, runs } = recordRuns();

    renderInSidebar(
      <WorkflowRunPanel
        inputVariables={[
          {
            key: 'visualAngle',
            label: 'Visual angle',
            required: true,
            type: 'text',
          },
          { key: 'duration', label: 'Duration', type: 'number' },
        ]}
        isRunning={false}
        onClose={vi.fn()}
        onRun={onRun}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Run' }));

    expect(screen.getByText('Visual angle is required')).toBeInTheDocument();
    expect(runs).toEqual([]);

    fireEvent.change(screen.getByRole('textbox', { name: /Visual angle/ }), {
      target: { value: ' low angle ' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Duration' }), {
      target: { value: '8' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));

    await waitFor(() =>
      expect(runs).toEqual([
        {
          options: { saveDefaults: false },
          values: { duration: 8, visualAngle: 'low angle' },
        },
      ]),
    );
  });

  it('runs with the list a JSON field holds, and refuses text that is none', async () => {
    const { onRun, runs } = recordRuns();
    renderInSidebar(
      <WorkflowRunPanel
        inputVariables={[
          { key: 'scenes', label: 'Scenes', required: true, type: 'json' },
          { key: 'extras', label: 'Extras', type: 'json' },
        ]}
        isRunning={false}
        onClose={vi.fn()}
        onRun={onRun}
      />,
    );
    const field = screen.getByRole('textbox', { name: /Scenes/ });
    const run = screen.getByRole('button', { name: 'Run' });

    fireEvent.change(field, { target: { value: '[{"narration": "Hi"' } });
    fireEvent.click(run);
    expect(await screen.findByText('Scenes is not valid JSON')).toBeVisible();
    expect(runs).toEqual([]);

    fireEvent.change(field, { target: { value: '[{"narration": "Hi"}]' } });
    fireEvent.click(run);
    await waitFor(() => expect(runs).toHaveLength(1));
    expect(runs[0].values.scenes).toEqual([{ narration: 'Hi' }]);
    expect(runs[0].values.extras).toBeUndefined();
  });
});
