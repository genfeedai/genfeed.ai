# Release notes

One file per stable release, named `<tag>.md` (for example `v0.3.4.md`). The file
is the Discord patch notes for that release: what a customer notices, in plain
language, grouped under bold headings. It is not a list of pull requests; the
GitHub release already carries the generated changelog.

Merge the file before the release is cut, together with the version bump. When a
Release run succeeds, `.github/workflows/announce-release.yml` posts the file to
the announcement channel with the repository secret `DISCORD_RELEASE_WEBHOOK_URL`.
To post a release by hand, run **Announce release** from the Actions tab with the
tag.

The same run also queues an X draft: `.github/workflows/draft-release-post.yml` sends
the file to the `release-x-post` workflow (genfeedai/catalog) through the repository
secrets `GENFEED_RELEASE_POST_WEBHOOK_URL` and `GENFEED_RELEASE_POST_WEBHOOK_SECRET`.
The workflow saves a draft on the brand's X account; a member reviews and schedules it.
Run **Draft release post** from the Actions tab with the tag to queue one by hand.
