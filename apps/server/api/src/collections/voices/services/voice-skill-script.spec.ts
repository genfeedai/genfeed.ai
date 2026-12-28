import {
  createVoiceWorld,
  HEYGEN,
  SCRIPT,
  userOf,
} from '@api/collections/voices/fixtures/voice-speech.fixture';
import { IngredientStatus } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

describe('a skill chosen for a voice', () => {
  it.each([
    ['on the own provider key', {}],
    ['on platform credits', HEYGEN],
  ])('is never read aloud %s', async (_, provider) => {
    const world = createVoiceWorld();

    await world.generate({ ...provider, requestedSkillSlugs: ['narration'] });

    expect(world.spoken).toEqual([SCRIPT]);
    expect(world.voices).toMatchObject([
      {
        providerData: { speechBilling: { characters: SCRIPT.length } },
        status: IngredientStatus.GENERATED,
      },
    ]);
  });

  it('costs what the quote said, the same as without it', async () => {
    const world = createVoiceWorld();
    const text = SCRIPT.repeat(20);
    const quote = await world.quote({ ...HEYGEN, text });

    await world.generate({ ...HEYGEN, text });
    await world.generate({
      ...HEYGEN,
      requestedSkillSlugs: ['narration'],
      text,
    });

    expect(world.charged).toEqual([quote, quote]);
  });

  it('may steer the script the person let us polish, which is what is charged', async () => {
    const world = createVoiceWorld();
    world.polish = (script, skills) =>
      skills?.includes('narration') ? 'Welcome! Come in.' : script;

    await world.generate({
      isVerbatim: false,
      requestedSkillSlugs: ['narration'],
    });

    expect(world.spoken).toEqual(['Welcome! Come in.']);
    expect(world.voices).toMatchObject([
      { providerData: { speechBilling: { characters: 17 } } },
    ]);
  });

  it('is refused without a brand, before anything is saved', async () => {
    const world = createVoiceWorld();

    await expect(
      world.generate({ requestedSkillSlugs: ['narration'] }, userOf()),
    ).rejects.toThrow('A selected skill is unavailable');

    expect(world.voices).toEqual([]);
    expect(world.spoken).toEqual([]);
  });
});
