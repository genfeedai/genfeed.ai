import type {
  ContentHarnessContribution,
  ContentHarnessInput,
  ContentHarnessPack,
  ContentKind,
} from './types';

const MOTION_FORMATS = new Set<ContentKind>(['ugc', 'video']);

/**
 * Words that mark a request for a phone-shot creator clip. Read from the topic
 * only: a `video` request carries the user's prompt there, and only a `ugc`
 * brief is trusted without a match.
 */
const UGC_SIGNAL =
  /\b(?:ugc|user[- ]generated|selfie|vlog|testimonials?|influencer|creator (?:video|clip|ad)|phone (?:video|clip|footage)|talk[- ]to[- ](?:the[- ])?camera|(?:talk(?:s|ing)?|speak(?:s|ing)?) (?:straight |directly )?(?:to|into) (?:the |her |his |their |a |an |your |my )?(?:phone|camera))\b/iu;

function isUgcRealismFormat(input: ContentHarnessInput): boolean {
  const { contentType, topic } = input.intent;
  if (!MOTION_FORMATS.has(contentType)) return false;
  return contentType === 'ugc' || UGC_SIGNAL.test(topic ?? '');
}

function buildUgcRealismContribution(
  input: ContentHarnessInput,
): ContentHarnessContribution {
  if (!isUgcRealismFormat(input)) {
    return {};
  }

  return {
    guardrails: [
      'No ring light, studio lighting, beauty filter, retouched or smoothed skin, model pose or stock-photo look.',
      'No cinematic grade, ultra-sharp polish or quality-booster words such as 4K or ultra HD.',
      'No face, clothing, background or product drift between cuts. No warped label or logo, and no generated text on screen.',
    ],
    styleDirectives: [
      'Shot like a real phone clip: handheld front-camera framing, uneven everyday daylight, slight wobble, a lived-in background, and a few hard cuts, each shot one action.',
      'Natural skin with visible pores, flyaway hair and small blinks. Speech has a pause or a restart in it. One person stays recognisable in every cut.',
      'Show the product in use with slow, simple motion and a readable label. Demonstrate what it does rather than a personal result.',
    ],
  };
}

/**
 * Built-in UGC realism pack: what a real phone clip looks like and which
 * flattering defaults a video model must be told to drop. It applies to `ugc`
 * briefs and to `video` requests whose prompt asks for a creator or selfie
 * clip. Registered for the `media` surface only, so it never reaches copy.
 */
export const UGC_REALISM_HARNESS_PACK: ContentHarnessPack = {
  capabilities: ['ugc-realism', 'media-render-guardrails'],
  contribute: buildUgcRealismContribution,
  description:
    'UGC realism pack: phone-clip framing, natural skin, hard cuts and a ban list of polished defaults.',
  id: 'ugc-realism',
  surfaces: ['media'],
  version: '1.0.0',
};
