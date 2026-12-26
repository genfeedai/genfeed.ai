import Image from 'next/image';
import type { AdsEntityNameProps } from '@/features/ads/props/ads-manager.props';

/** An item's name, after its picture when it has one. */
export default function AdsEntityName({
  row: { creative, name },
}: AdsEntityNameProps) {
  const thumbnail = creative?.thumbnailUrl ?? creative?.imageUrl;
  return thumbnail ? (
    <span className="flex items-center gap-3">
      <Image
        alt=""
        className="size-10 shrink-0 rounded object-cover"
        height={40}
        src={thumbnail}
        unoptimized
        width={40}
      />
      {name}
    </span>
  ) : (
    name
  );
}
