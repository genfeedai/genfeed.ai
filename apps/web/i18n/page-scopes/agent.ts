import generationReceipts from '../../messages/en/pages/generationReceipts.json';
import library from '../../messages/en/pages/library.json';
import onboarding from '../../messages/en/pages/onboarding.json';
import studioPlayground from '../../messages/en/pages/studioPlayground.json';

const messages = {
  library: { knowledge: library.knowledge },
  generationReceipts,
  onboarding: { journey: onboarding.journey },
  // The start screen's prompt tiles.
  studioPlayground: {
    promptGallery: {
      detailsFor: studioPlayground.promptGallery.detailsFor,
      exampleAlt: studioPlayground.promptGallery.exampleAlt,
      kind: studioPlayground.promptGallery.kind,
      use: studioPlayground.promptGallery.use,
    },
  },
};

export default messages;
