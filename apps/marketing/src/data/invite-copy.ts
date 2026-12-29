/** The words the private page and its Markdown copy share. */
export const INVITE_CLAIM_BUTTON_LABEL = 'Claim this profile';

export function invitePreparedLine(brandName: string): string {
  return `Prepared by Genfeed for ${brandName}. Nothing here has been published.`;
}

export function inviteClaimInstructions(isClaimable: boolean): string {
  return isClaimable
    ? `To claim this profile, open this page and press "${INVITE_CLAIM_BUTTON_LABEL}". We email the claim link to the address this page was prepared for, and only that address can claim it.`
    : 'Claiming is not open yet. Ask the person who sent you this link.';
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long',
  timeZone: 'UTC',
});

export function inviteExpiryLine(expiresAt: string): string {
  return `This private link works until ${DATE_FORMAT.format(new Date(expiresAt))}.`;
}
