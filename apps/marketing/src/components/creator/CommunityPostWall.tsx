import type { CommunityPostsProps } from '@props/content/creator.props';
import CreatorPostGrid from './CreatorPostGrid';
import CreatorWallTile from './CreatorWallTile';

/** Posts from many creators on the wall the profiles use. */
export default function CommunityPostWall({
  posts,
}: CommunityPostsProps): React.ReactElement {
  return (
    <CreatorPostGrid isWide>
      {posts.map(({ brand, handle, post }) => (
        <CreatorWallTile
          brand={brand}
          handle={handle}
          key={post.id}
          post={post}
        />
      ))}
    </CreatorPostGrid>
  );
}
