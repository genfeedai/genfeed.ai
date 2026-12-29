import type { CreatorIdentityProps } from '@props/content/creator.props';
import { BrandAvatar } from '@ui/primitives/brand-avatar';

/** The picture, name, handle and bio at the top of a creator's page. */
export default function CreatorIdentity({
  avatarSrc,
  description,
  handle,
  label,
}: CreatorIdentityProps): React.ReactElement {
  return (
    <>
      <BrandAvatar
        alt={`${label} logo`}
        name={label}
        size="3xl"
        src={avatarSrc}
      />

      <div className="min-w-0">
        <h1 className="break-words text-2xl font-semibold leading-tight text-foreground">
          {label}
        </h1>
        <p className="text-sm text-foreground/60">@{handle}</p>
      </div>

      {description ? (
        <p className="max-w-md text-balance text-sm leading-relaxed text-foreground/80">
          {description}
        </p>
      ) : null}
    </>
  );
}
