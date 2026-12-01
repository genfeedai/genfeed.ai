import { isConsentRequiredForRequest } from '@ui/shell/consent';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Whether this visitor is in the EEA, the UK or Switzerland on a hosted site, from
 * the country Vercel resolves for the request. It only decides if the consent banner shows;
 * the Google tags start denied for these countries on their own.
 */
export function GET(request: Request): NextResponse {
  return NextResponse.json(
    {
      isConsentRequired: isConsentRequiredForRequest(request),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
