import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { redirect } from 'next/navigation';

/** A bare rail path opens the rail's first page. */
export default function AdminCustomersIndexPage() {
  redirect(APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS);
}
