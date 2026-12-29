import { buildProtectedResourceMetadataPaths } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import { DM_SANS_VARIABLE_WOFF2_BASE64 } from '@genfeedai/ui/static/dm-sans-font';
import { DM_SANS_FONT_RESOURCE_PATH } from '@genfeedai/ui/static/font';
import { MCP_BRAND_ICON_FILES } from '@mcp/mcp/brand-icons';
import {
  getMcpProtectedResourceMetadata,
  getMcpServerCard,
  getPublicMcpResourceMetadataUrl,
  getPublicMcpUrl,
} from '@mcp/mcp/setup-page';
import type { Express, Request, Response } from 'express';

export const MCP_SERVER_CARD_PATHS = [
  '/.well-known/mcp.json',
  '/.well-known/mcp/server-card.json',
  '/.well-known/mcp/server-cards.json',
] as const;

export const OPENAI_APPS_CHALLENGE_PATH = '/.well-known/openai-apps-challenge';

/**
 * The plain-text token OpenAI's plugin portal issues to prove this host is ours
 * (Plugins, MCPs, Connect, Domain verification). It lives in SSM as
 * OPENAI_APPS_CHALLENGE_TOKEN, not in source. It is public by design: the
 * portal fetches it unauthenticated and compares it byte for byte.
 */
function getOpenAiAppsChallengeToken(): string | null {
  return process.env.OPENAI_APPS_CHALLENGE_TOKEN?.trim() || null;
}

/**
 * Unauthenticated discovery documents, registered directly on the Express
 * instance so they sit outside the `/v1` global prefix.
 *
 * Every route answers with `Access-Control-Allow-Origin: *`: an MCP client
 * running in a browser fetches these documents cross-origin before it holds
 * any credential, so the restrictive credentialed CORS policy the rest of the
 * service uses cannot apply here (#4553 defect 4).
 */
export function registerWellKnownRoutes(expressApp: Express): void {
  expressApp.get(DM_SANS_FONT_RESOURCE_PATH, (_req: Request, res: Response) => {
    res
      .set('Access-Control-Allow-Origin', '*')
      .set('Cache-Control', 'public, max-age=3600')
      .set('Content-Type', 'font/woff2')
      .set('X-Content-Type-Options', 'nosniff')
      .status(200)
      .send(Buffer.from(DM_SANS_VARIABLE_WOFF2_BASE64, 'base64'));
  });
  // RFC 9728 §3: a resource whose identifier carries a path component
  // (`.../mcp`) has its metadata at the well-known path suffixed with that
  // path. The bare path is kept for clients that ignore §3; both serve the
  // same document (#4553 defect 2).
  for (const path of buildProtectedResourceMetadataPaths(getPublicMcpUrl())) {
    expressApp.get(path, (_req: Request, res: Response) => {
      res
        .set('Access-Control-Allow-Origin', '*')
        .set('Cache-Control', 'public, max-age=300')
        .status(200)
        .json(getMcpProtectedResourceMetadata());
    });
  }

  for (const endpoint of ['claude', 'admin', 'chatgpt'] as const) {
    const modePath = new URL(getPublicMcpResourceMetadataUrl(endpoint))
      .pathname;
    expressApp.get(modePath, (_req: Request, res: Response) => {
      res
        .set('Access-Control-Allow-Origin', '*')
        .set('Cache-Control', 'public, max-age=300')
        .status(200)
        .json(getMcpProtectedResourceMetadata(endpoint));
    });
  }

  // `serverInfo.icons` must be same-origin with the MCP server, so the
  // brand icons are served here rather than from the CDN.
  for (const [path, icon] of Object.entries(MCP_BRAND_ICON_FILES)) {
    expressApp.get(path, (_req: Request, res: Response) => {
      res
        .set('Access-Control-Allow-Origin', '*')
        .set('Cache-Control', 'public, max-age=86400')
        .set('Content-Type', icon.mimeType)
        .set('X-Content-Type-Options', 'nosniff')
        .status(200)
        .send(icon.body);
    });
  }

  expressApp.get(OPENAI_APPS_CHALLENGE_PATH, (_req: Request, res: Response) => {
    const token = getOpenAiAppsChallengeToken();
    if (!token) {
      res.status(404).end();
      return;
    }
    res
      .set('Cache-Control', 'public, max-age=300')
      .set('Content-Type', 'text/plain; charset=utf-8')
      .set('X-Content-Type-Options', 'nosniff')
      .status(200)
      .send(token);
  });

  for (const path of MCP_SERVER_CARD_PATHS) {
    expressApp.get(path, (_req: Request, res: Response) => {
      res
        .set('Access-Control-Allow-Origin', '*')
        .set('Cache-Control', 'public, max-age=3600')
        .status(200)
        .json(getMcpServerCard());
    });
  }
}
