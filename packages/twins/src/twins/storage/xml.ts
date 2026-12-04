const ESCAPES: Record<string, string> = {
  '"': '&quot;',
  '&': '&amp;',
  "'": '&apos;',
  '<': '&lt;',
  '>': '&gt;',
};

export function escapeXml(value: string): string {
  return value.replace(
    /["&'<>]/gu,
    (character) => ESCAPES[character] ?? character,
  );
}

export function xmlResponse(body: string, status = 200): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
    headers: { 'content-type': 'application/xml' },
    status,
  });
}

export function s3Error(
  status: number,
  code: string,
  message: string,
  resource: string,
): Response {
  return xmlResponse(
    `<Error><Code>${code}</Code><Message>${escapeXml(message)}</Message><Resource>${escapeXml(resource)}</Resource></Error>`,
    status,
  );
}
