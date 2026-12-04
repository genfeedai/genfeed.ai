import type { StripeObject } from './state.js';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function money(amount: number | null, currency: string): string {
  return amount === null
    ? 'Save card'
    : `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

/** The twin's hosted Checkout: three buttons stand for pay, decline and wait. */
export function checkoutPage(session: StripeObject, notice = ''): string {
  const id = escapeHtml(session.id);
  const isOpen = session.status === 'open';
  const button = (action: string, label: string) =>
    `<form method="post" action="/c/pay/${id}/${action}"><button type="submit">${label}</button></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Checkout twin</title></head><body>
<main><h1>Checkout twin</h1>
<p>Session ${id} (${escapeHtml(String(session.mode))}) · status ${escapeHtml(String(session.status))}</p>
<p>Total: ${escapeHtml(money(session.amount_total as number | null, String(session.currency)))}</p>
${notice ? `<p role="alert">${escapeHtml(notice)}</p>` : ''}
${isOpen ? `${button('complete', 'Pay with test card 4242')}${button('decline', 'Pay with declined card')}${button('expire', 'Expire session')}` : ''}
</main></body></html>`;
}

export function portalPage(session: StripeObject): string {
  const back = escapeHtml(String(session.return_url ?? '/'));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Billing portal twin</title></head><body>
<main><h1>Billing portal twin</h1><p>Customer ${escapeHtml(String(session.customer))}</p><a href="${back}">Return</a></main></body></html>`;
}
