import Image from 'next/image';
import type { AdsEntityNameProps } from '@/features/ads/props/ads-manager.props';

/** An item's name, and a detail under it, after its picture when it has one. */
export default function AdsEntityName({
  detail,
  row: { creative, name },
}: AdsEntityNameProps) {
  const thumbnail = creative?.thumbnailUrl ?? creative?.imageUrl;
  return (
    <span className="flex min-w-0 items-center gap-3">
      {thumbnail ? (
        <Image
          alt=""
          className="size-10 shrink-0 rounded object-cover"
          height={40}
          src={thumbnail}
          unoptimized
          width={40}
        />
      ) : null}
      <span className="flex min-w-0 flex-col">
        <span>{name}</span>
        {detail ? (
          <span className="text-xs text-muted-foreground">{detail}</span>
        ) : null}
      </span>
    </span>
  );
}
