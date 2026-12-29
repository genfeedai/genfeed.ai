import { readdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MCP_CATALOG_TOOLS } from '../mcp-catalog/catalog';
import { AGENT_ONLY_TOOLS } from './agent-only/index';
import { BRAND_FROM_URL_TOOLS } from './brand-from-url.tools';
import { BRAND_INTERVIEW_TOOLS } from './brand-interview.tools';
import { SOURCE_TOOLS } from './index';
import { MCP_ADMIN_TOOLS } from './mcp-only/admin.tools';
import { MCP_ONLY_TOOLS } from './mcp-only/index';
import { OVERLAP_TOOLS } from './overlap.tools';
import { OVERLAP_INSPIRATION_TOOLS } from './overlap-inspiration.tools';
import { VISUAL_CODE_TOOLS } from './visual-code.tools';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_MODULE_LINES = 500;
const REQUIRED_ROLES = new Set(['user', 'admin', 'superadmin']);

function listToolModuleFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...listToolModuleFiles(full));
    } else if (entry.name.endsWith('.tools.ts')) {
      out.push(full);
    }
  }
  return out;
}

function countLines(filePath: string): number {
  return readFileSync(filePath, 'utf8').replace(/\n$/, '').split('\n').length;
}

describe('hand-authored action definitions', () => {
  it('has no duplicate action names', () => {
    const names = SOURCE_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('advertises recurring caption openings through the existing trends operation', () => {
    const insights = SOURCE_TOOLS.find((tool) => tool.name === 'get_insights');
    const trends = SOURCE_TOOLS.find((tool) => tool.name === 'get_trends');
    expect(insights?.description).toContain('caption openings');
    expect(trends?.description).toContain('captionOpenings');
    expect(trends?.description).toContain('untrusted');
  });

  it('lets get_trends narrow outliers to one watched format and marks guesses', () => {
    const trends = SOURCE_TOOLS.find((tool) => tool.name === 'get_trends');
    expect(trends?.parameters.properties.outlierFormat).toMatchObject({
      enum: expect.arrayContaining(['demo', 'talking_head', 'other']),
      type: 'string',
    });
    expect(trends?.description).toContain('Never present a guess as a fact');
  });

  it('lets get_trends narrow outliers to creators or brands', () => {
    const tool = SOURCE_TOOLS.find(
      (candidate) => candidate.name === 'get_trends',
    );
    expect(tool?.parameters.properties.outlierPostedBy).toMatchObject({
      enum: ['creator', 'brand'],
      type: 'string',
    });
  });

  it('concatenates every definition shard in order', () => {
    const authored = [
      ...VISUAL_CODE_TOOLS,
      ...OVERLAP_TOOLS,
      ...OVERLAP_INSPIRATION_TOOLS,
      ...AGENT_ONLY_TOOLS,
      ...MCP_ONLY_TOOLS,
      ...BRAND_INTERVIEW_TOOLS,
      ...BRAND_FROM_URL_TOOLS,
    ];
    expect(SOURCE_TOOLS.slice(0, authored.length)).toEqual(authored);
    // The merged MCP tools follow, composed from the authored tools.
    expect(
      SOURCE_TOOLS.slice(authored.length).map((tool) => tool.name),
    ).toEqual(MCP_CATALOG_TOOLS.map((tool) => tool.name));
  });

  it('keeps surface intent out of definition shards', () => {
    for (const tool of SOURCE_TOOLS) {
      expect(tool).not.toHaveProperty('surfaces');
    }
  });

  it('keeps mutation policy out of definition shards', () => {
    for (const tool of SOURCE_TOOLS) {
      expect(tool).not.toHaveProperty('mutationPolicy');
    }
  });

  it('exposes a well-formed definition for every action', () => {
    for (const tool of SOURCE_TOOLS) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.parameters.type).toBe('object');
      expect(typeof tool.parameters.properties).toBe('object');
      expect(typeof tool.creditCost).toBe('number');
      expect(REQUIRED_ROLES.has(tool.requiredRole)).toBe(true);
    }
  });

  it('keeps MCP admin definitions behind platform superadmin authorization', () => {
    expect(MCP_ADMIN_TOOLS.length).toBeGreaterThan(0);
    expect(
      MCP_ADMIN_TOOLS.every(
        (tool) =>
          tool.requiredRole ===
          (tool.name === 'resolve_approval' ? 'admin' : 'superadmin'),
      ),
    ).toBe(true);
  });

  it('keeps every definition module within the line budget', () => {
    const files = listToolModuleFiles(HERE);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(countLines(file), file).toBeLessThanOrEqual(MAX_MODULE_LINES);
    }
  });
});
