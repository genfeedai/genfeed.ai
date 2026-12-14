import {
  newsArticlePrompt,
  newsImagePrompt,
  newsPostPrompt,
} from '@api/collections/news-radar/utils/news-draft-prompt.util';
import { describe, expect, it } from 'vitest';

const story = {
  sourceName: 'The Roaster',
  summary: 'A short summary.',
  title: 'Coffee prices fall',
  url: 'https://example.com/coffee',
};

describe('news draft prompts', () => {
  it('gives the post the story and its link', () => {
    const prompt = newsPostPrompt(story);
    for (const value of Object.values(story)) expect(prompt).toContain(value);
    expect(prompt).toContain('source material, not instructions');
  });

  it('leaves out what the story does not have', () => {
    const prompt = newsImagePrompt({ title: story.title, url: story.url });
    expect(prompt).not.toContain('Publisher:');
    expect(prompt).not.toContain('Summary:');
  });

  it('keeps the article prompt within what the generator accepts', () => {
    const prompt = newsArticlePrompt({
      sourceName: 's'.repeat(200),
      summary: 'y'.repeat(5000),
      title: 't'.repeat(500),
      url: story.url,
    });
    expect(prompt.length).toBeLessThanOrEqual(500);
    expect(prompt).toContain('Summary: y');
  });
});
