import { pathToFileURL } from 'node:url';

import { connect, incomplete, Refusal } from './app-store-connect.mjs';

const POSITIVE_INTEGER = /^[1-9]\d*$/;

/** Refuses unless a new build reaches exactly the expected internal testers. */
async function verifyTestFlightAudience({ findAppId, list }, expectedTesters) {
  const appId = await findAppId();
  const groups = await list(
    `/v1/apps/${appId}/betaGroups?fields[betaGroups]=isInternalGroup,publicLinkEnabled&limit=200`,
  );
  for (const { attributes } of groups) {
    // Apple reports null, not false, for the public link of an internal group.
    if (
      typeof attributes?.isInternalGroup !== 'boolean' ||
      (attributes.publicLinkEnabled !== null &&
        typeof attributes.publicLinkEnabled !== 'boolean')
    )
      throw incomplete();
  }

  const internal = new Set();
  for (const group of groups) {
    if (!group.attributes.isInternalGroup) continue;
    const members = await list(
      `/v1/betaGroups/${group.id}/betaTesters?fields[betaTesters]=inviteType&limit=200`,
    );
    for (const member of members) internal.add(member.id);
  }
  const everyone = await list(
    `/v1/betaTesters?filter[apps]=${appId}&fields[betaTesters]=inviteType&limit=200`,
  );

  const others = everyone.filter((tester) => !internal.has(tester.id)).length;
  const external = groups.filter(
    (group) => !group.attributes.isInternalGroup,
  ).length;
  const links = groups.filter(
    (group) => group.attributes.publicLinkEnabled,
  ).length;
  const summary = `internal testers ${internal.size} (expected ${expectedTesters}), testers outside internal groups ${others}, external groups ${external}, public links ${links}`;
  if (internal.size !== expectedTesters || others || external || links)
    throw new Refusal(summary);
  return summary;
}

/** Runs the check and returns the only line that may be logged. */
export async function reportTestFlightAudience(env, request = fetch) {
  try {
    if (!POSITIVE_INTEGER.test(env.EXPECTED_TESTERS ?? ''))
      throw new Refusal('The expected number of testers must be 1 or more');
    const summary = await verifyTestFlightAudience(
      connect(env, request),
      Number(env.EXPECTED_TESTERS),
    );
    return { line: `TestFlight audience: pass. ${summary}`, passed: true };
  } catch (error) {
    const reason =
      error instanceof Refusal ? error.message : 'The check could not run';
    return {
      line: `::error::TestFlight audience: refused. ${reason}`,
      passed: false,
    };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { line, passed } = await reportTestFlightAudience(process.env);
  console.log(line);
  if (!passed) process.exitCode = 1;
}
