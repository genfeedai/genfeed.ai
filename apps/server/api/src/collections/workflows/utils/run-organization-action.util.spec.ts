import { holdToRunOrganization } from '@api/collections/workflows/utils/run-organization-action.util';
import { describe, expect, it } from 'vitest';

const run = (input: Record<string, unknown>) =>
  holdToRunOrganization(
    'demo.action',
    async () => 'ran',
  )({
    context: { organizationId: 'org-1' },
    input,
  } as never);

describe('holdToRunOrganization', () => {
  it.each([
    ['nothing', {}],
    ['the run organization', { request: { organizationId: 'org-1' } }],
  ])('runs an input that names %s', async (_name, input) => {
    await expect(run(input)).resolves.toBe('ran');
  });

  it.each([
    ['the input', { organizationId: 'org-2' }],
    ['the request', { request: { organizationId: 'org-2' } }],
    ['the state', { state: { organizationId: 'org-2' } }],
    ['an empty value', { request: { organizationId: '' } }],
  ])('refuses another organization named in %s', async (_name, input) => {
    await expect(run(input)).rejects.toThrow('own organization');
  });
});
