import {
  canonicalPromptSlotColumns,
  promptRenderRecord,
  promptSlotColumns,
} from '@api/collections/prompts/utils/prompt-slots.util';

describe('canonicalPromptSlotColumns', () => {
  it('syncs legacy visual columns alongside assetType, intent and structuredSlots JSON', () => {
    const columns = canonicalPromptSlotColumns(
      {
        action: 'pausing mid-sip',
        assetType: 'image',
        avoid: ['watermarks'],
        camera: 'close-up',
        intent: 'Launch hero image',
        lighting: 'golden-hour',
        style: 'editorial',
        subject: 'founder holding espresso',
      },
      { camera: 'user', subject: 'enhanced' },
    );

    expect(columns).toEqual({
      action: 'pausing mid-sip',
      assetType: 'image',
      blacklists: ['watermarks'],
      camera: 'close up',
      intent: 'Launch hero image',
      lighting: 'golden hour',
      structuredSlots: {
        prompt: {
          action: 'pausing mid-sip',
          assetType: 'image',
          avoid: ['watermarks'],
          camera: 'close up',
          intent: 'Launch hero image',
          lighting: 'golden hour',
          style: 'editorial',
          subject: 'founder holding espresso',
        },
        provenance: { camera: 'user', subject: 'enhanced' },
      },
      style: 'editorial',
      subject: 'founder holding espresso',
    });
  });

  it('returns an empty object when canonical prompt is absent', () => {
    expect(canonicalPromptSlotColumns(undefined)).toEqual({});
  });
});

describe('promptSlotColumns', () => {
  it('keeps only the filled slots and renames avoid to blacklists', () => {
    expect(
      promptSlotColumns({
        action: 'running',
        blacklist: ['blur'],
        cameraMovement: ' dolly in ',
        lighting: '',
        subject: 'a dog',
      }),
    ).toEqual({
      action: 'running',
      blacklists: ['blur'],
      cameraMovement: 'dolly in',
      subject: 'a dog',
    });
  });

  it('returns an empty object when nothing was filled in', () => {
    expect(promptSlotColumns({})).toEqual({});
  });
});

describe('promptRenderRecord', () => {
  it('records the sent text as prose', () => {
    expect(promptRenderRecord('a dog running.')).toEqual({
      renderTarget: 'prose',
      renderedPrompt: 'a dog running.',
    });
  });
});

describe('promptSlotColumns scene facts', () => {
  it('keeps layout, scale, constraints and continuity out of the columns and in structuredSlots', () => {
    const columns = promptSlotColumns({
      layout: 'Far side: Vincent. Near side: the opponent.',
      scale: 'Racket 68 cm.',
      subject: 'two padel players',
    });

    expect(columns).toEqual({
      structuredSlots: {
        sceneFacts: {
          layout: 'Far side: Vincent. Near side: the opponent.',
          scale: 'Racket 68 cm.',
        },
      },
      subject: 'two padel players',
    });
    expect(columns).not.toHaveProperty('layout');
    expect(columns).not.toHaveProperty('scale');
  });

  it('adds no structuredSlots when no scene fact is set', () => {
    expect(promptSlotColumns({ subject: 'a fox' })).toEqual({
      subject: 'a fox',
    });
  });
});
