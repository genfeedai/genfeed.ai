import { pathToFileURL } from 'node:url';

import { connect, incomplete, Refusal } from './app-store-connect.mjs';

const STATE = /^[A-Z_]+$/;
const VERSION = /^\d+(\.\d+)*$/;
const DATE = /^[\dT:.+Z-]+$/;
const UNKNOWN = 'not reported';

/** Anything that is not a plain state, version or date stays out of the log. */
const show = (value, pattern) =>
  typeof value === 'string' && pattern.test(value) ? value : UNKNOWN;

const isAtLeast = (version, minimum) =>
  version.localeCompare(minimum, 'en', { numeric: true }) >= 0;

function tally(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return (
    [...counts].map(([value, count]) => `${count} ${value}`).join(', ') ||
    'none'
  );
}

async function describeLatestBuild({ findAppId, list, read }) {
  const appId = await findAppId();
  const [builds, groups] = await Promise.all([
    list(
      `/v1/builds?filter[app]=${appId}&fields[builds]=version,uploadedDate,expired,processingState,minOsVersion,buildAudienceType,usesNonExemptEncryption&limit=200`,
    ),
    list(
      `/v1/apps/${appId}/betaGroups?fields[betaGroups]=isInternalGroup,hasAccessToAllBuilds&limit=200`,
    ),
  ]);
  const uploadedAt = (build) => Date.parse(build.attributes?.uploadedDate);
  if (builds.some((build) => Number.isNaN(uploadedAt(build))))
    throw incomplete();
  const [latest] = builds.toSorted((a, b) => uploadedAt(b) - uploadedAt(a));
  if (!latest) return ['Builds: none'];

  const internal = groups.filter((group) => group.attributes?.isInternalGroup);
  const [detail, assigned, members] = await Promise.all([
    read(`/v1/builds/${latest.id}/buildBetaDetail`),
    list(
      `/v1/betaGroups?filter[builds]=${latest.id}&fields[betaGroups]=isInternalGroup&limit=200`,
    ),
    Promise.all(
      internal.map((group) =>
        list(
          `/v1/betaGroups/${group.id}/betaTesters?fields[betaTesters]=state,appDevices&limit=200`,
        ),
      ),
    ),
  ]);

  const build = latest.attributes;
  const minimum = show(build.minOsVersion, VERSION);
  const testers = [
    ...new Map(members.flat().map((tester) => [tester.id, tester])).values(),
  ];
  const systems = testers
    .flatMap((tester) => tester.attributes?.appDevices ?? [])
    .filter((device) => device?.platform === 'IOS')
    .map((device) => show(device.osVersion, VERSION));
  const supported = systems.filter(
    (version) =>
      version !== UNKNOWN && minimum !== UNKNOWN && isAtLeast(version, minimum),
  );
  const withEveryBuild = internal.filter(
    (group) => group.attributes.hasAccessToAllBuilds === true,
  );
  const withThisBuild = assigned.filter(
    (group) => group.attributes?.isInternalGroup,
  );

  return [
    `Latest of ${builds.length} builds: number ${show(build.version, VERSION)}, uploaded ${show(build.uploadedDate, DATE)}`,
    `Processing: ${show(build.processingState, STATE)}, expired: ${build.expired === true}, audience: ${show(build.buildAudienceType, STATE)}`,
    `Internal testing: ${show(detail?.data?.attributes?.internalBuildState, STATE)}`,
    `Export compliance answered: ${typeof build.usesNonExemptEncryption === 'boolean'}`,
    `Minimum iOS: ${minimum}`,
    `Internal groups: ${internal.length}, receiving every build: ${withEveryBuild.length}, listed on this build: ${withThisBuild.length}`,
    `Internal testers: ${tally(testers.map((tester) => show(tester.attributes?.state, STATE)))}`,
    `Known iOS devices: ${systems.length}, new enough for this build: ${supported.length}`,
  ];
}

/** Reads the latest build's state and returns the only lines to log. */
export async function reportTestFlightStatus(env, request = fetch) {
  try {
    return {
      lines: await describeLatestBuild(connect(env, request)),
      passed: true,
    };
  } catch (error) {
    const reason =
      error instanceof Refusal ? error.message : 'The status could not be read';
    return { lines: [`::error::TestFlight status: ${reason}`], passed: false };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { lines, passed } = await reportTestFlightStatus(process.env);
  console.log(lines.join('\n'));
  if (!passed) process.exitCode = 1;
}
