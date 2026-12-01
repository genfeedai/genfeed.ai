import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { redirect } from 'next/navigation';

/** A bare rail path opens the rail's first page. */
export default function AdminAutomationIndexPage() {
  redirect(APP_ROUTES.ADMIN.AUTOMATION.MODELS);
}
