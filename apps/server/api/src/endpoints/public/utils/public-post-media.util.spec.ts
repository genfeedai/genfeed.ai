import { publicPostMediaWhere } from './public-post-media.util';

const some = (category: string[]) => ({
  ingredientLinks: {
    some: { ingredient: { category: { in: category }, isDeleted: false } },
  },
});

describe('publicPostMediaWhere', () => {
  it('lists a post with any video among videos', () => {
    expect(publicPostMediaWhere('video')).toEqual(some(['VIDEO']));
  });

  it('keeps a post with a video out of the image list', () => {
    expect(publicPostMediaWhere('image')).toEqual({
      ...some(['IMAGE', 'GIF']),
      NOT: some(['VIDEO']),
    });
  });

  it('leaves out text-only posts when either kind will do', () => {
    expect(publicPostMediaWhere('any')).toEqual(
      some(['IMAGE', 'GIF', 'VIDEO']),
    );
  });

  it.each([undefined, '', 'VIDEO', 'audio'])('narrows nothing for %j', (v) => {
    expect(publicPostMediaWhere(v)).toBeUndefined();
  });
});
