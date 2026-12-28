import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (relativePath: string) =>
  readFileSync(join(__dirname, relativePath), 'utf8');

describe('Admin organizations routes', () => {
  it('renders the organizations list at /admin/customers/organizations without awaiting route inputs', () => {
    const source = read('page.tsx');

    expect(source).toContain('<AdminOrganizationsLanding />');
    expect(source).not.toMatch(/await\s+(params|searchParams)/);
    expect(source).not.toContain('redirect');
  });

  it('renders the organization detail page at /admin/customers/organizations/:id from the route param', () => {
    const page = read('[id]/page.tsx');
    const detail = read('[id]/organization-detail-page.tsx');

    expect(page).toContain('<OrganizationDetailPage activeTab="analytics" />');
    expect(page).not.toMatch(/await\s+(params|searchParams)/);
    expect(detail).toContain('useRouteParams');
    expect(detail).not.toContain("get('id')");
  });

  it('serves the organization library at its own route as a tab beside analytics', () => {
    const library = read('[id]/library/page.tsx');
    const detail = read('[id]/organization-detail-page.tsx');

    expect(library).toContain('<OrganizationDetailPage activeTab="library" />');
    expect(library).not.toMatch(/await\s+(params|searchParams)/);
    expect(detail).toContain('/library`');
    expect(detail).toContain('<OrganizationLibrary');
  });
});
