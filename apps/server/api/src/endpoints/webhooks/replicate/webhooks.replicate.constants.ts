/**
 * Hosts Replicate serves prediction output from.
 *
 * Replicate's webhook signing key is scoped to the account, not the endpoint,
 * and has no self-serve rotation — so a single leak of it is permanent, and a
 * valid signature stops being proof that Replicate sent the body. Output URLs
 * are fetched server-side from inside the VPC, which makes an unconstrained
 * `output` a forged-callback SSRF primitive as well as a way to write arbitrary
 * media into a real user's library.
 *
 * Predictions are delivered from `*.replicate.delivery`; `replicate.com` covers
 * the API and CDN hosts the same payloads occasionally reference.
 */
const REPLICATE_OUTPUT_HOST_SUFFIXES: readonly string[] = [
  'replicate.com',
  'replicate.delivery',
];

/**
 * Exact hosts Replicate serves output from outside its own domains.
 *
 * Since December 2026 `black-forest-labs/flux-2-klein-4b` returns signed URLs
 * on Replicate's AI gateway bucket on Cloudflare R2 (17 rejected deliveries
 * between 2026-12-01 and 12-02). The host carries the owning account id, so it
 * is pinned whole: `*.r2.cloudflarestorage.com` is rentable by anyone and would
 * reopen the forged-callback SSRF this list exists to block.
 */
const REPLICATE_OUTPUT_EXACT_HOSTS: readonly string[] = [
  'ai-gateway-outputs.0d37909e38d3e99c29fa2cd343ac421a.r2.cloudflarestorage.com',
];

/**
 * Whether `candidate` is an HTTPS URL on a Replicate-owned host.
 *
 * Plain `http:` is rejected outright: Replicate never serves output over it, and
 * permitting it would reopen the link-local metadata endpoints this check
 * exists to block.
 */
export function isAllowedReplicateOutputUrl(
  candidate: unknown,
): candidate is string {
  if (typeof candidate !== 'string' || candidate.length === 0) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();

  return (
    REPLICATE_OUTPUT_EXACT_HOSTS.includes(hostname) ||
    REPLICATE_OUTPUT_HOST_SUFFIXES.some(
      (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
    )
  );
}

/**
 * The host of an output URL that failed the allowlist, for the log line that
 * reports the rejection. Hostname only: the path of a signed delivery URL is a
 * credential, and an unparseable value is named as such.
 */
export function describeRejectedReplicateOutputHost(candidate: string): string {
  try {
    const { hostname, protocol } = new URL(candidate);
    return `${protocol}//${hostname}`;
  } catch {
    return 'unparseable';
  }
}
