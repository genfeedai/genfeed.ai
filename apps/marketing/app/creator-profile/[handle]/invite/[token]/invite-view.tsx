import {
  inviteClaimInstructions,
  inviteExpiryLine,
  invitePreparedLine,
} from '@data/invite-copy';
import type { InviteViewProps } from '@props/content/invite.props';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { InlineMessage } from '@ui/primitives/inline-message';
import ClaimProfileButton from '@web-components/creator/ClaimProfileButton';
import CreatorFrame from '@web-components/creator/CreatorFrame';
import CreatorIdentity from '@web-components/creator/CreatorIdentity';
import CreatorSection from '@web-components/creator/CreatorSection';
import InvitePostCard from '@web-components/creator/InvitePostCard';
import ViewTracker from '@web-components/creator/ViewTracker';

const ACTION_CLASS =
  'h-14 w-full justify-center rounded-full text-base font-semibold';

/**
 * A prepared profile behind its private link: who prepared it and for whom,
 * the claim, the reviewed brand context and every pinned draft. All of it is in
 * the server's HTML, so the reader's agent can read it too.
 */
export default function InviteView({ preview, token }: InviteViewProps) {
  const { brand, expiresAt, handle, isClaimable, items } = preview;
  const context = [
    { label: 'Tone', value: brand.tone },
    { label: 'Style', value: brand.style },
    { label: 'Audience', value: brand.audience?.join(', ') },
    { label: 'Values', value: brand.values?.join(', ') },
    { label: 'Messaging', value: brand.messagingPillars?.join(', ') },
  ].filter((row) => Boolean(row.value));

  return (
    <CreatorFrame
      bannerAlt={`${brand.name} banner`}
      bannerUrl={brand.bannerUrl}
    >
      <header className="flex flex-col items-center gap-3 text-center">
        <CreatorIdentity
          avatarSrc={brand.logoUrl}
          description={brand.description}
          handle={handle}
          label={brand.name}
        />
        <p className="text-balance text-sm font-medium text-foreground">
          {invitePreparedLine(brand.name)}
        </p>
        <div className="flex w-full flex-col gap-3 pt-2">
          {isClaimable ? (
            <ClaimProfileButton className={ACTION_CLASS} inviteToken={token} />
          ) : null}
          <InlineMessage className="text-center" tone="muted">
            {inviteClaimInstructions(isClaimable)}
          </InlineMessage>
          <p className="text-xs text-foreground/50">
            {inviteExpiryLine(expiresAt)}
          </p>
        </div>
      </header>

      <CreatorSection title="Drafts" total={items.length}>
        <div className="space-y-4">
          {items.map((item) => (
            <InvitePostCard
              avatarUrl={brand.logoUrl}
              brandName={brand.name}
              handle={handle}
              item={item}
              key={item.id}
            />
          ))}
        </div>
      </CreatorSection>

      <CreatorSection title="Brand context" total={context.length}>
        <DefinitionList className="space-y-3 px-1 text-sm">
          {context.map((row) => (
            <div key={row.label}>
              <DefinitionTerm>{row.label}</DefinitionTerm>
              <DefinitionDetail>{row.value}</DefinitionDetail>
            </div>
          ))}
        </DefinitionList>
      </CreatorSection>

      {/* Counted from the reader's browser: fetching the page is not a view. */}
      <ViewTracker id={token} target="invite" />
    </CreatorFrame>
  );
}
