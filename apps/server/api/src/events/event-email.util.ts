/** `jane.doe@example.com` -> `j***@example.com`, for a page that must not echo the address. */
export function maskEventEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) {
    return '***';
  }
  return `${email[0]}***${email.slice(at)}`;
}

export function normalizeEventEmail(email: string): string {
  return email.trim().toLowerCase();
}
