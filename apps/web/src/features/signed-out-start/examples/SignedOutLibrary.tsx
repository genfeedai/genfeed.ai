'use client';

import Masonry from '@ui/display/masonry/Masonry';
import type { SignedOutPostsProps } from '../props/signed-out-examples.props';
import SignedOutExampleEmpty from './SignedOutExampleEmpty';
import SignedOutExampleFrame from './SignedOutExampleFrame';
import SignedOutPostTile from './SignedOutPostTile';

/** The Library with the pictures and videos Genfeed published itself. */
export default function SignedOutLibrary({ posts }: SignedOutPostsProps) {
  const withMedia = posts.filter(({ media }) => media);

  return (
    <SignedOutExampleFrame section="library">
      {withMedia.length > 0 ? (
        <Masonry gap={12} isList minColumnWidth={160}>
          {withMedia.map((post) => (
            <SignedOutPostTile key={post.id} post={post} />
          ))}
        </Masonry>
      ) : (
        <SignedOutExampleEmpty />
      )}
    </SignedOutExampleFrame>
  );
}
