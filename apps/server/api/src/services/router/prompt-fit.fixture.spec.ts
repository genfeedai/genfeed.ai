import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzePrompt } from '@api/services/router/prompt-analysis.util';
import {
  GENERAL_PROMPT_FIT,
  PROMPT_FIT_DESCRIPTIONS,
  PROMPT_FIT_QUESTION,
} from '@api/services/router/prompt-fit.service';
import { MODEL_STRENGTH_DESCRIPTIONS } from '@genfeedai/contracts/constants';

const FIXTURE_DIR = join(process.cwd(), 'test/fixtures/typed-decisions');

interface FixtureRow {
  expected: string;
  options: string[];
  question: string;
  state: { category: string; prompt: string };
}

const rows: FixtureRow[] = readFileSync(
  join(FIXTURE_DIR, 'model-router-prompt-fit.jsonl'),
  'utf8',
)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));

describe('prompt-fit eval fixture', () => {
  it('labels every row with a strength or general, and covers each one', () => {
    const labels = new Set([
      ...Object.keys(MODEL_STRENGTH_DESCRIPTIONS),
      GENERAL_PROMPT_FIT,
    ]);

    expect(rows.every((row) => labels.has(row.expected))).toBe(true);
    for (const label of labels) {
      expect(
        rows.filter((row) => row.expected === label).length,
      ).toBeGreaterThanOrEqual(8);
    }
  });

  it('sends image and video prompts only, each prompt once', () => {
    expect(
      rows.every((row) => ['image', 'video'].includes(row.state.category)),
    ).toBe(true);
    expect(new Set(rows.map((row) => row.state.prompt)).size).toBe(rows.length);
  });

  it('sends the option descriptions the router sends', () => {
    const descriptions = JSON.parse(
      readFileSync(
        join(FIXTURE_DIR, 'model-router-prompt-fit.descriptions.json'),
        'utf8',
      ),
    );

    expect(descriptions).toEqual(PROMPT_FIT_DESCRIPTIONS);
  });

  it('asks the question and offers the options the router does', () => {
    const options = Object.keys(PROMPT_FIT_DESCRIPTIONS);

    for (const row of rows) {
      expect(row.question).toBe(PROMPT_FIT_QUESTION);
      expect([...row.options].sort()).toEqual([...options].sort());
    }
  });

  it('pins what the keyword fallback scores on the tuned rows and the held-out rows', () => {
    const score = (file: string) => {
      const data: FixtureRow[] = readFileSync(join(FIXTURE_DIR, file), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const correct = data.filter(
        (row) =>
          (analyzePrompt(row.state.prompt).detectedFeatures[0] ??
            GENERAL_PROMPT_FIT) === row.expected,
      ).length;
      return { correct, total: data.length };
    };

    // The keyword table was tuned on the first set, so its 78 says little. The
    // held-out set was written afterwards and is the number to trust. A change
    // that moves either should update the fixture README with it.
    expect(score('model-router-prompt-fit.jsonl')).toEqual({
      correct: 78,
      total: 81,
    });
    expect(score('model-router-prompt-fit.holdout.jsonl')).toEqual({
      correct: 32,
      total: 43,
    });
  });
});
