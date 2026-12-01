import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import BusinessDashboard from './business-dashboard';

export const generateMetadata = createAdminPageMetadata('businessAnalytics');

export default function BusinessAnalyticsPage() {
  return <BusinessDashboard />;
}
