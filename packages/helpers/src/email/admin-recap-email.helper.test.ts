import { describe, expect, it } from 'vitest';
import {
  type AdminRecapDelta,
  type AdminRecapReport,
  buildAdminRecapEmail,
  deriveAdminRecapFlags,
  formatAdminRecapChange,
} from './admin-recap-email.helper';

const d = (current: number, previous: number): AdminRecapDelta => ({
  current,
  previous,
});

function quietReport(): AdminRecapReport {
  return {
    content: {
      byCategory: [{ category: 'IMAGE', count: 40 }],
      failedGenerations: d(1, 1),
      generated: d(40, 30),
      topBrands: [{ brand: 'Acme', count: 40, organization: 'Acme Co' }],
    },
    credits: {
      spent: d(1000, 900),
      topSpenders: [{ credits: 1000, organization: 'Acme Co' }],
    },
    emails: { bounced: d(0, 0), complained: d(0, 0), sent: d(100, 90) },
    failures: {
      byReason: [],
      openWorkflowFailures: 0,
      workflowFailures: d(0, 0),
    },
    publishing: {
      byPlatform: [{ failed: 0, platform: 'instagram', published: 20 }],
      failed: d(0, 0),
      published: d(20, 18),
    },
    revenue: {
      activeSubscriptions: 5,
      cancelledSubscriptions: d(0, 1),
      grossMarginPercent: 0.6,
      grossMarginUsd: d(60, 50),
      newSubscriptions: d(2, 1),
      pastDueSubscriptions: 0,
      providerCostUsd: d(40, 35),
      revenueUsd: d(100, 85),
    },
    signups: {
      latestOrganizations: ['Acme Co'],
      onboardedUsers: d(3, 2),
      organizations: d(4, 3),
      users: d(5, 4),
    },
    weekEnd: '2026-11-30T00:00:00.000Z',
    weekStart: '2026-11-23T00:00:00.000Z',
  };
}

describe('formatAdminRecapChange', () => {
  it('shows signed percentages, new and flat', () => {
    expect(formatAdminRecapChange(d(150, 100))).toBe('+50%');
    expect(formatAdminRecapChange(d(50, 100))).toBe('-50%');
    expect(formatAdminRecapChange(d(5, 0))).toBe('new');
    expect(formatAdminRecapChange(d(0, 0))).toBe('flat');
    expect(formatAdminRecapChange(d(7, 7))).toBe('flat');
  });
});

describe('deriveAdminRecapFlags', () => {
  it('raises nothing for a healthy week', () => {
    expect(deriveAdminRecapFlags(quietReport())).toEqual([]);
  });

  it('flags a failing publish rate and ranks danger above warning', () => {
    const report = quietReport();
    report.publishing.published = d(10, 20);
    report.publishing.failed = d(10, 1);
    report.revenue.pastDueSubscriptions = 2;

    const flags = deriveAdminRecapFlags(report);

    expect(flags.map((flag) => [flag.title, flag.tone])).toEqual([
      ['Publishing is failing', 'danger'],
      ['Payments past due', 'warning'],
    ]);
  });

  it('ignores a handful of failures that is not a rate problem', () => {
    const report = quietReport();
    report.publishing.published = d(500, 400);
    report.publishing.failed = d(3, 0);

    expect(deriveAdminRecapFlags(report)).toEqual([]);
  });

  it('flags negative margin, open failures, complaints and zero sign-ups', () => {
    const report = quietReport();
    report.revenue.grossMarginUsd = d(-12, 30);
    report.failures.openWorkflowFailures = 14;
    report.emails.complained = d(1, 0);
    report.signups.users = d(0, 4);

    expect(deriveAdminRecapFlags(report).map((flag) => flag.title)).toEqual([
      'Gross margin is negative',
      'Open agent failures',
      'Spam complaints',
      'No new sign-ups',
    ]);
  });
});

describe('buildAdminRecapEmail', () => {
  it('renders the period, headline numbers and the all-clear', () => {
    const { html, subject } = buildAdminRecapEmail(quietReport());

    expect(subject).toBe('Genfeed weekly recap: Nov 23 - Nov 29');
    expect(html).toContain('Nothing needs attention this week');
    expect(html).toContain('$100.00');
    expect(html).toContain('Acme Co');
    expect(html).toContain('/admin/economics/unit-economics');
  });

  it('escapes organization labels', () => {
    const report = quietReport();
    report.credits.topSpenders = [
      { credits: 10, organization: '<img src=x onerror=alert(1)>' },
    ];

    const { html } = buildAdminRecapEmail(report);

    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('lists attention items before the numbers', () => {
    const report = quietReport();
    report.revenue.pastDueSubscriptions = 3;

    const { html } = buildAdminRecapEmail(report);

    expect(html.indexOf('Payments past due')).toBeGreaterThan(-1);
    expect(html.indexOf('Payments past due')).toBeLessThan(
      html.indexOf('The week in numbers'),
    );
  });
});
