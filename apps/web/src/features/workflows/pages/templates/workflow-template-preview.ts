import { MediaType } from '@genfeedai/contracts';
import type { WorkflowTemplateExampleOutput } from '@genfeedai/contracts/interfaces';

// Owned illustrations are kept separate from verified workflow outputs.
// Never turn an arbitrary template key or workflow metadata into an asset URL.
const showcasePrefix = /^showcase-/;
const covers = [
  [
    /^template-(founder-|research-|provider-|weekly-article)/,
    '/storyboard-presets/founderStory.webp',
  ],
  [
    /^template-(youtube-|single-image|daily-image|motivational|story-film-(illustration|poster))/,
    '/workflow-previews/editorial.webp',
  ],
  [
    /^template-(multi-platform-resize|image-series|carousel-)/,
    '/workflow-previews/keyframes.webp',
  ],
  [
    /^template-(virtual-staging|floor-plan|instagram-remix|ad-remix|model-comparison)/,
    '/storyboard-presets/beforeAfter.webp',
  ],
  [
    /^template-(launch-|ugc-|scripted-|single-video|image-to-video|full-pipeline)/,
    '/storyboard-presets/productLaunch.webp',
  ],
  [
    /^template-(local-|compose-|localize-|talking-|generate-speaking|avatar-)/,
    '/app-catalog/editor.webp',
  ],
  [
    /^template-(story-|social-media-video|scheduled-video)/,
    '/app-catalog/storyboard.webp',
  ],
  [/^template-.*trend/, '/app-catalog/discovery.webp'],
  [
    /^template-(release|daily-brand|content-|weekly-brand)/,
    '/app-catalog/messages.webp',
  ],
] as const;

export function templateIllustration(
  itemId?: string,
): WorkflowTemplateExampleOutput | undefined {
  const id = itemId?.replace(showcasePrefix, 'template-');
  if (!id) return;
  if (
    id === 'template-fashion-camera-loop' ||
    id === 'template-camera-motion-test'
  ) {
    return {
      mediaType: MediaType.VIDEO,
      posterUrl:
        id === 'template-camera-motion-test'
          ? '/workflow-previews/editorial.webp'
          : '/workflow-previews/fashion-camera-loop.webp',
      url:
        id === 'template-camera-motion-test'
          ? '/workflow-previews/camera-motion-test.mp4'
          : '/workflow-previews/fashion-camera-loop.mp4',
    };
  }
  if (id === 'template-keyframe-contact-sheet')
    return {
      mediaType: MediaType.IMAGE,
      url: '/workflow-previews/keyframes.webp',
    };
  const url = covers.find(([pattern]) => pattern.test(id))?.[1];
  if (url) return { mediaType: MediaType.IMAGE, url };
}
