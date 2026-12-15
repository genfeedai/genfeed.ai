import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BriefCard } from './BriefCard';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );

  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

// The shared thumbnail fetches a real grant; here it only shows the item.
vi.mock('@ui/layouts/lightbox/LightboxMedia', () => ({
  LightboxThumbnail: ({ item }: { item: { id: string } }) => (
    <span data-ingredient={item.id} />
  ),
}));

const styleOptions = [
  {
    media: { ingredientId: 'ing_1', kind: 'video' as const },
    platform: 'instagram',
    terms: ['film noir', 'low-key lighting'],
    title: 'Night shift',
  },
  {
    media: { ingredientId: 'ing_2', kind: 'image' as const },
    platform: 'instagram',
    terms: [],
    title: 'Still life',
  },
];

function card(
  overrides: Partial<AgentUiActionOf<'brief_card'>> = {},
): AgentUiActionOf<'brief_card'> {
  return {
    brandRules: ['Open on the product', 'Pacing: fast'],
    briefId: 'brief_ab12',
    format: 'video',
    hook: 'Stop scrolling: this takes ten seconds',
    id: 'brief-brief_ab12',
    kitRevision: 7,
    lengthSeconds: 8,
    reference: { id: 'post_9', source: 'own', title: 'Skincare reel' },
    scenes: [
      { durationSeconds: 3, id: 'scene-1', title: 'Open' },
      {
        description: 'Hands show the result',
        durationSeconds: 5,
        id: 'scene-2',
        title: 'Show',
      },
    ],
    title: 'Brief',
    type: 'brief_card',
    versionCount: 3,
    ...overrides,
  };
}

describe('BriefCard', () => {
  it('sends the look the person picked, with its terms', () => {
    const onUiAction = vi.fn();
    render(
      <BriefCard action={card({ styleOptions })} onUiAction={onUiAction} />,
    );

    const look = screen.getByRole('button', { name: /film noir/ });
    fireEvent.click(look);
    expect(look).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Generate one' }));

    const { prompt } = onUiAction.mock.calls[0][1];
    expect(prompt).toContain('ing_1 (film noir, low-key lighting)');
    expect(prompt).not.toContain('Night shift');
  });

  it('generates without a look when none is picked or the pick is cleared', () => {
    const onUiAction = vi.fn();
    render(
      <BriefCard action={card({ styleOptions })} onUiAction={onUiAction} />,
    );

    const look = screen.getByRole('button', { name: /Still life/ });
    fireEvent.click(look);
    fireEvent.click(look);
    fireEvent.click(screen.getByRole('button', { name: 'Generate one' }));

    expect(onUiAction.mock.calls[0][1].prompt).not.toContain('Use the look');
  });

  it('shows a chosen look and offers no others', () => {
    render(<BriefCard action={card({ style: 'film noir' })} />);
    expect(screen.getByTestId('brief-style').textContent).toContain(
      'film noir',
    );
    expect(screen.queryByTestId('brief-style-options')).toBeNull();
  });

  it('shows the hook, the scenes with timing, the reference and the kit', () => {
    render(<BriefCard action={card()} />);

    expect(
      screen.getByText('Stop scrolling: this takes ten seconds'),
    ).toBeTruthy();
    const scenes = screen.getByTestId('brief-scenes');
    expect(scenes.textContent).toContain('Open');
    expect(scenes.textContent).toContain('3s');
    expect(scenes.textContent).toContain('Hands show the result');
    expect(screen.getByTestId('brief-reference').textContent).toContain(
      'Skincare reel',
    );
    const kit = screen.getByTestId('brief-kit').textContent ?? '';
    expect(kit).toContain('Revision 7');
    expect(kit).toContain('Open on the product');
    expect(screen.getByTestId('brief-card').textContent).toContain('8s');
  });

  it('marks scenes taken from the reference video and shows where each sits in it', () => {
    render(
      <BriefCard
        action={card({
          scenes: [
            {
              endSeconds: 4,
              fromReference: true,
              id: 'scene-1',
              startSeconds: 0,
              title: 'Hook',
            },
            {
              endSeconds: 12.5,
              fromReference: true,
              id: 'scene-2',
              startSeconds: 4,
              title: 'Close-up',
            },
          ],
        })}
      />,
    );

    expect(screen.getByTestId('brief-scenes-from-reference')).toBeTruthy();
    expect(
      screen.getAllByTestId('brief-scene-span').map((span) => span.textContent),
    ).toEqual(['0s to 4s', '4s to 12.5s']);
  });

  it('shows no reference marker for scenes the agent proposed', () => {
    render(<BriefCard action={card()} />);

    expect(screen.queryByTestId('brief-scenes-from-reference')).toBeNull();
    expect(screen.queryByTestId('brief-scene-span')).toBeNull();
  });

  it('generates nothing until a button is pressed, then sends the prompt once', () => {
    const onUiAction = vi.fn();
    render(<BriefCard action={card()} onUiAction={onUiAction} />);
    expect(onUiAction).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', { name: 'Generate 3 versions' }),
    );

    expect(onUiAction).toHaveBeenCalledTimes(1);
    expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
      prompt: expect.stringContaining(
        'Generate 3 versions of brief brief_ab12',
      ),
    });
    for (const name of ['Generate 3 versions', 'Generate one', 'Edit brief']) {
      expect(
        (screen.getByRole('button', { name }) as HTMLButtonElement).disabled,
      ).toBe(true);
    }
    expect(screen.getByTestId('brief-sent')).toBeTruthy();
  });

  it('asks for one version, or for a change, without generating', () => {
    const one = vi.fn();
    const { unmount } = render(<BriefCard action={card()} onUiAction={one} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate one' }));
    expect(one).toHaveBeenCalledWith('send_prompt', {
      prompt: expect.stringContaining('Generate one version of brief'),
    });
    unmount();

    const edit = vi.fn();
    render(<BriefCard action={card()} onUiAction={edit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit brief' }));
    expect(edit).toHaveBeenCalledWith('send_prompt', {
      prompt: expect.stringContaining('Do not generate anything'),
    });
  });

  it('says when the brand has no approved kit and quotes no price', () => {
    render(
      <BriefCard
        action={card({ brandRules: [], kitRevision: undefined })}
        onUiAction={vi.fn()}
      />,
    );
    expect(screen.getByTestId('brief-kit').textContent).toContain(
      'No approved kit yet',
    );
    expect(screen.getByTestId('brief-card').textContent).not.toMatch(
      /credit|price|cost/i,
    );
  });

  it('keeps the buttons off when the card cannot send', () => {
    render(<BriefCard action={card()} />);
    expect(
      (
        screen.getByRole('button', {
          name: 'Generate 3 versions',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});
