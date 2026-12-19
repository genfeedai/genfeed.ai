import agentCampaigns from '../../messages/en/pages/agentCampaigns.json';
import analytics from '../../messages/en/pages/analytics.json';
import autopilot from '../../messages/en/pages/autopilot.json';
import botAccountLinks from '../../messages/en/pages/botAccountLinks.json';
import contentRuns from '../../messages/en/pages/contentRuns.json';
import livestreamBots from '../../messages/en/pages/livestreamBots.json';
import models from '../../messages/en/pages/models.json';
import posts from '../../messages/en/pages/posts.json';
import publishing from '../../messages/en/pages/publishing.json';
import workflows from '../../messages/en/pages/workflows.json';

const messages = {
  analytics: { performanceDataset: analytics.performanceDataset },
  models: { retired: models.retired },
  // The Runs calendar is the Publishing calendar, which brings its own copy.
  posts: { calendar: posts.calendar },
  publishing: { calendar: publishing.calendar },
  workflows,
  autopilot,
  botAccountLinks,
  agentCampaigns,
  livestreamBots,
  contentRuns,
};

export default messages;
