import { getPublishedReleases } from '@data/releases.data';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';
import {
  formatReleaseDate,
  releaseDescription,
  releaseNotes,
  releasePath,
  releaseSummary,
} from '../release-notes';
import ReleaseContent from './release-content';

export const revalidate = 300;
export const dynamicParams = true;

interface ReleasePageProps {
  params: Promise<{ version: string }>;
}

/** A failed list leaves release pages to render, then cache, on first visit. */
export async function generateStaticParams(): Promise<{ version: string }[]> {
  try {
    const releases = await getPublishedReleases();
    return releases.map((release) => ({ version: release.tag }));
  } catch {
    return [];
  }
}

/**
 * Lets a failed lookup throw: only a version missing from a complete list is a
 * 404, and Next.js keeps serving the last good page when a refresh throws.
 */
async function findRelease(version: string) {
  const releases = await getPublishedReleases();
  return releases.find(
    (release) => release.tag === decodeURIComponent(version),
  );
}

export async function generateMetadata(
  { params }: ReleasePageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { version } = await params;
  const release = await findRelease(version);
  if (!release) {
    return { robots: { follow: false, index: false } };
  }

  const summary = releaseSummary(releaseNotes(release.body, release.tag));
  const date = formatReleaseDate(release.publishedAt);
  const description = releaseDescription(release.tag, date, summary);

  return createPageMetadataWithCanonical(
    `${release.tag} release notes`,
    description,
    releasePath(release.tag),
  )({}, parent);
}

export default async function ReleasePage({ params }: ReleasePageProps) {
  const { version } = await params;
  const release = await findRelease(version);
  if (!release) {
    notFound();
  }

  return <ReleaseContent release={release} />;
}
