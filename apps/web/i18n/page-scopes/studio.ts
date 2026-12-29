import articles from '../../messages/en/pages/articles.json';
import generationReceipts from '../../messages/en/pages/generationReceipts.json';
import library from '../../messages/en/pages/library.json';
import studioClipper from '../../messages/en/pages/studioClipper.json';
import studioEditor from '../../messages/en/pages/studioEditor.json';
import studioEditorLock from '../../messages/en/pages/studioEditorLock.json';
import studioEditorPanels from '../../messages/en/pages/studioEditorPanels.json';
import studioMotion from '../../messages/en/pages/studioMotion.json';
import studioPlayground from '../../messages/en/pages/studioPlayground.json';
import studioStoryboard from '../../messages/en/pages/studioStoryboard.json';
import turboProjects from '../../messages/en/pages/turboProjects.json';

const messages = {
  articles: { edit: articles.edit },
  library: {
    inspector: { versions: library.inspector.versions },
    knowledge: library.knowledge,
    performance: library.performance,
    recovery: library.recovery,
    review: library.review,
    stack: library.stack,
    tags: library.tags,
    teamReview: { state: library.teamReview.state },
  },
  studioClipper,
  studioStoryboard,
  studioEditorLock,
  studioPlayground,
  studioEditor,
  studioMotion,
  turboProjects,
  generationReceipts,
  studioEditorPanels,
};

export default messages;
