import activities from '../../messages/en/pages/activities.json';
import analytics from '../../messages/en/pages/analytics.json';
import automation from '../../messages/en/pages/automation.json';
import brandSocialMedia from '../../messages/en/pages/brandSocialMedia.json';
import posts from '../../messages/en/pages/posts.json';
import tasks from '../../messages/en/pages/tasks.json';
import workspaceOverview from '../../messages/en/pages/workspaceOverview.json';

const messages = {
  automation: { workflowExecutions: automation.workflowExecutions },
  analytics: {
    accounts: analytics.accounts,
    reporting: analytics.reporting,
    organizationOverview: analytics.organizationOverview,
  },
  workspaceOverview,
  tasks,
  activities,
  posts: { list: posts.list },
  brandSocialMedia,
};

export default messages;
