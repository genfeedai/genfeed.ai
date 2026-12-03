import type { CreatorMasonryProps } from '@props/content/creator.props';

/**
 * The one masonry layout of the public site: the creator wall and the blog
 * share it. One column on a phone, two from `sm`, three from `lg`, never more.
 * Tiles keep their own shape and the columns fill from the top.
 *
 * CSS columns, not the client-side `Masonry`: the page is server-rendered, and
 * `Masonry` sets its column count after hydration, which would paint one
 * column first and then jump on a wide screen.
 */
export default function CreatorMasonry({
  items,
}: CreatorMasonryProps): React.ReactElement | null {
  if (items.length === 0) {
    return null;
  }

  return (
    <ul className="columns-1 gap-1.5 sm:columns-2 lg:columns-3">
      {items.map((item) => (
        <li className="mb-1.5 break-inside-avoid" key={item.id}>
          {item.node}
        </li>
      ))}
    </ul>
  );
}
