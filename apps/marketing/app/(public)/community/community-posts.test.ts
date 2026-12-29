import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import { describe, expect, it } from 'vitest';
import { pickHighlights, withCreators } from './community-posts';

const post = (id: string, slug: string, totalViews?: number) =>
  ({ brand: { id: `brand-${slug}`, slug }, id, totalViews }) as Post;

const ids = (posts: ReturnType<typeof withCreators>) =>
  posts.map((item) => item.post.id);

describe('withCreators', () => {
  it('uses the directory entry, which carries the creator picture', () => {
    const listed = { id: 'brand-koro', label: 'Koro', slug: 'koro' } as Brand;

    expect(withCreators([post('p1', 'koro')], [listed])[0]?.brand).toBe(listed);
  });

  it('keeps a post whose creator is not in the directory page', () => {
    expect(withCreators([post('p1', 'koro')], [])[0]?.handle).toBe('koro');
  });

  it('leaves out a post with no creator page to link to', () => {
    expect(withCreators([post('p1', ''), { id: 'p2' } as Post], [])).toEqual(
      [],
    );
  });
});

describe('pickHighlights', () => {
  it('takes the most viewed post of each creator', () => {
    const posts = withCreators(
      [
        post('koro-low', 'koro', 10),
        post('koro-top', 'koro', 900),
        post('koro-second', 'koro', 800),
        post('nora', 'nora', 50),
        post('unmeasured', 'loop'),
        post('last', 'acme'),
      ],
      [],
    );

    expect(ids(pickHighlights(posts))).toEqual([
      'koro-top',
      'nora',
      'unmeasured',
    ]);
  });
});
