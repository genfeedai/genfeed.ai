import { MediaType } from '@genfeedai/contracts';
import type { WorkflowTemplateExampleOutput } from '@genfeedai/contracts/interfaces';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import {
  type GenerationSetupLookPreviewTile,
  getGenerationSetupLookPreviewTile,
} from '@/features/studio/constants/generation-setup-look-preview.constant';

// Owned illustrations are kept separate from verified workflow outputs.
// Never turn an arbitrary template key or workflow metadata into an asset URL.

type Illustration = WorkflowTemplateExampleOutput & {
  tile?: GenerationSetupLookPreviewTile;
};
const SYSTEM_PREFIX = /^system-/;
const covers = [
  [
    /^template-(virtual-staging|floor-plan|ad-remix|model-comparison)/,
    cdnAsset('/assets/storyboard-presets/beforeAfter.webp'),
  ],
  [
    /^template-(launch-|ugc-|scripted-|single-video|image-to-video|full-pipeline)/,
    cdnAsset('/assets/storyboard-presets/productLaunch.webp'),
  ],
  [
    /^template-(founder-x|research-|provider-|weekly-article)/,
    cdnAsset('/assets/storyboard-presets/founderStory.webp'),
  ],
] as const;

const shots = [
  [/^template-founder-editorial/, 'style', 'sketch'],
  [/^template-youtube-shorts/, 'style', 'comic'],
  [/^template-youtube-recap/, 'camera', 'wide-angle'],
  [/^template-youtube-livestream/, 'lighting', 'rim-light'],
  [/^template-youtube-thumbnail-variations/, 'style', 'digital-art'],
  [/^template-(youtube-|single-image)/, 'lighting', 'neon'],
  [
    /^template-(one-shot-director|compose-video|local-footage|localize)/,
    'lighting',
    'cinematic',
  ],
  [
    /^template-(founder-newsletter|release-|motivational)/,
    'style',
    'minimalist',
  ],
  [/^template-instagram/, 'camera', 'fisheye'],
  [/^template-(avatar-|talking-|generate-speaking)/, 'camera', 'portrait'],
  [/^template-(social-media-video|scheduled-video)/, 'scene', 'urban-street'],
  [
    /^template-(multi-platform-resize|image-series|carousel-)/,
    'camera',
    'drone',
  ],
  [/^template-story-film-(motion|render)/, 'style', 'cinematic'],
  [/^template-story-film-(poster|illustration)/, 'style', 'oil-painting'],
  [/^template-story-film-(script|scenes)/, 'style', 'noir'],
  [/^template-story-(credits|radio|film-speech)/, 'mood', 'dreamy'],
  [/^template-(story-|daily-image)/, 'style', 'anime'],
  [/^template-(weekly-brand|content-|daily-brand)/, 'scene', 'city-skyline'],
  [/^template-.*trend/, 'lighting', 'golden-hour'],
] as const;

// Pick a stable crop from CDN artwork for workflows without a poster.
function coverTile(id: string) {
  const match = shots.find(([pattern]) => pattern.test(id));
  if (match) return getGenerationSetupLookPreviewTile(match[1], match[2], true);
}

export function templateIllustration(id?: string): Illustration | undefined {
  if (!id || id.startsWith('featured-')) return;
  const key = id.replace(SYSTEM_PREFIX, 'template-');
  if (
    key === 'template-fashion-camera-loop' ||
    key === 'template-camera-motion-test'
  ) {
    return {
      mediaType: MediaType.VIDEO,
      posterUrl:
        key === 'template-camera-motion-test'
          ? cdnAsset('/assets/workflow-previews/editorial.webp')
          : cdnAsset('/assets/workflow-previews/fashion-camera-loop.webp'),
      url:
        key === 'template-camera-motion-test'
          ? cdnAsset('/assets/workflow-previews/camera-motion-test.mp4')
          : cdnAsset('/assets/workflow-previews/fashion-camera-loop.mp4'),
    };
  }
  if (key === 'template-keyframe-contact-sheet')
    return {
      mediaType: MediaType.IMAGE,
      url: cdnAsset('/assets/workflow-previews/keyframes.webp'),
    };
  const url = covers.find(([pattern]) => pattern.test(key))?.[1];
  if (url) return { mediaType: MediaType.IMAGE, url };
  const tile = coverTile(key);
  if (tile) return { mediaType: MediaType.IMAGE, url: tile.atlasUrl, tile };
}
