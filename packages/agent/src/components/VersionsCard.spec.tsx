import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VersionsCard } from './VersionsCard';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );

  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

// Each tile follows its own asset through the shared result preview.
vi.mock('@genfeedai/agent/components/AgentChatMessageCards', () => ({
  ContentPreviewCard: ({
    action,
    onUiAction,
  }: {
    action: { assetId: string; status: string };
    onUiAction?: (type: string, payload: { prompt: string }) => void;
  }) => (
    <div data-asset={action.assetId} data-status={action.status}>
      <button
        onClick={() =>
          onUiAction?.('send_prompt', {
            prompt: `Use this video (asset ${action.assetId}) as the pick.`,
          })
        }
        type="button"
      >
        Use this
      </button>
    </div>
  ),
}));

function card(
  overrides: Partial<AgentUiActionOf<'versions_card'>> = {},
): AgentUiActionOf<'versions_card'> {
  const onBrand = {
    brandMode: 'approved_brand',
    kitRevision: 7,
    referenceId: 'post_9',
    rulesApplied: ['short-video'],
  };
  return {
    briefId: 'brief_ab12',
    id: 'versions-brief_ab12-r1',
    rounds: 1,
    title: 'Versions',
    type: 'versions_card',
    versions: ['a1', 'a2', 'a3'].map((assetId, index) => ({
      assetId,
      assetKind: 'video' as const,
      id: `v${index + 1}`,
      label: `Version ${index + 1}`,
      onBrand,
      round: 1,
      status: 'processing' as const,
    })),
    ...overrides,
  };
}

describe('VersionsCard', () => {
  it('shows one tile per version, each following its own asset', () => {
    render(<VersionsCard action={card()} onUiAction={vi.fn()} />);

    const tiles = screen.getAllByTestId('version-tile');
    expect(tiles).toHaveLength(3);
    expect(
      tiles.map((tile) =>
        tile.querySelector('[data-asset]')?.getAttribute('data-asset'),
      ),
    ).toEqual(['a1', 'a2', 'a3']);
  });

  it('names the kit revision, the rule and the reference for each version', () => {
    render(<VersionsCard action={card()} onUiAction={vi.fn()} />);

    const line = screen.getAllByTestId('version-on-brand')[0].textContent;
    expect(line).toBe(
      'On brand: brand kit revision 7; rule short-video; reference post_9.',
    );
  });

  it('claims nothing for a version without a receipt, and says so for a raw one', () => {
    const base = card();
    render(
      <VersionsCard
        action={{
          ...base,
          versions: [
            { ...base.versions[0], onBrand: undefined },
            {
              ...base.versions[1],
              onBrand: { brandMode: 'raw', rulesApplied: [] },
            },
          ],
        }}
        onUiAction={vi.fn()}
      />,
    );

    const lines = screen.getAllByTestId('version-on-brand');
    expect(lines).toHaveLength(1);
    expect(lines[0].textContent).toBe('Made without the brand kit.');
  });

  it('picking a version sends that version, by asset id', () => {
    const onUiAction = vi.fn();
    render(<VersionsCard action={card()} onUiAction={onUiAction} />);

    const second = screen.getAllByTestId('version-tile')[1];
    fireEvent.click(within(second).getByRole('button', { name: 'Use this' }));

    expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
      prompt: expect.stringContaining('asset a2'),
    });
  });

  it('adds a round with Generate more, once', () => {
    const onUiAction = vi.fn();
    render(<VersionsCard action={card()} onUiAction={onUiAction} />);

    const more = screen.getByRole('button', { name: 'Generate more' });
    fireEvent.click(more);
    fireEvent.click(more);

    expect(onUiAction).toHaveBeenCalledTimes(1);
    expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
      prompt: expect.stringContaining('as round 2'),
    });
  });

  it('titles a later round', () => {
    render(<VersionsCard action={card({ rounds: 2 })} onUiAction={vi.fn()} />);
    expect(screen.getByRole('heading').textContent).toBe('Versions · round 2');
  });
});
