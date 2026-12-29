/**
 * One rolling issue per check that runs on master after merges (#11442).
 *
 * A red run opens the issue or comments on it; the next green run closes it.
 * GitHub answers 5xx now and then, sometimes after the write went through, so
 * the whole operation is retried and every attempt first reads what is already
 * recorded for this run. When the retries run out the error is thrown: a status
 * that was not recorded must fail the job.
 */

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000];

const sleep = (delayMs) =>
  new Promise((resolve) => setTimeout(resolve, delayMs));

function isTransient(error) {
  return error?.status === 429 || error?.status >= 500;
}

async function commentOnce(github, issue, body) {
  const comments = await github.paginate(github.rest.issues.listComments, {
    ...issue,
    per_page: 100,
  });
  if (comments.some((comment) => comment.body === body)) return;
  await github.rest.issues.createComment({ ...issue, body });
}

async function applyMasterStatus({
  body,
  github,
  isGreen,
  note,
  owner,
  repo,
  title,
}) {
  const open = await github.paginate(github.rest.issues.listForRepo, {
    owner,
    per_page: 100,
    repo,
    state: 'open',
  });
  const tracker = open.find(
    (issue) => !issue.pull_request && issue.title === title,
  );

  if (!tracker) {
    if (isGreen) return;
    await github.rest.issues.create({
      body: `${body}\n\n${note}`,
      owner,
      repo,
      title,
    });
    return;
  }

  const issue = { issue_number: tracker.number, owner, repo };
  if (isGreen) {
    await commentOnce(github, issue, body);
    await github.rest.issues.update({
      ...issue,
      state: 'closed',
      state_reason: 'completed',
    });
    return;
  }

  // An earlier attempt opened the issue with this run's report.
  if (tracker.body === `${body}\n\n${note}`) return;
  await commentOnce(github, issue, body);
}

export async function recordMasterStatus({
  core,
  details = '',
  failure,
  github,
  isGreen,
  note,
  owner,
  repo,
  runUrl,
  sha,
  title,
  wait = sleep,
}) {
  const revision = `\`${sha.slice(0, 9)}\`: ${runUrl}`;
  const status = {
    body: isGreen
      ? `Green again on ${revision}`
      : `${failure} ${revision}${details}`,
    github,
    isGreen,
    note,
    owner,
    repo,
    title,
  };

  for (let attempt = 0; ; attempt += 1) {
    try {
      await applyMasterStatus(status);
      return;
    } catch (error) {
      if (!isTransient(error) || attempt === RETRY_DELAYS_MS.length) {
        throw error;
      }
      core.warning(
        `GitHub API error ${error.status} while updating "${title}"; retrying.`,
      );
      await wait(RETRY_DELAYS_MS[attempt]);
    }
  }
}
