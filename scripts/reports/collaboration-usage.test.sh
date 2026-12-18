#!/usr/bin/env bash
# Run with standard PG connection variables. All fixtures are session-local.
set -euo pipefail
cd "$(dirname "$0")"
actual=$(psql -XqAt -v ON_ERROR_STOP=1 <<'SQL'
SET search_path TO pg_temp, pg_catalog;
CREATE TEMP TABLE organizations (id text, "userId" text, "billingAccountId" text, "isDeleted" boolean DEFAULT false);
CREATE TEMP TABLE organization_settings ("organizationId" text, "subscriptionTier" text);
CREATE TEMP TABLE billing_accounts (id text, "isDeleted" boolean, "planTier" text);
CREATE TEMP TABLE billing_account_organizations ("organizationId" text, "billingAccountId" text, status text, "isDeleted" boolean DEFAULT false);
CREATE TEMP TABLE members ("organizationId" text, "userId" text, "isActive" boolean DEFAULT true, "isDeleted" boolean DEFAULT false);
CREATE TEMP TABLE users (id text, email text);
CREATE TEMP TABLE invitations ("organizationId" text, email text, "expiresAt" timestamp DEFAULT now() + interval '1 day',
  status text DEFAULT 'pending', "revokedAt" timestamp, "acceptedAt" timestamp, "isDeleted" boolean DEFAULT false);
ALTER TABLE invitations ADD COLUMN id serial;
CREATE TEMP TABLE warmup_accounts ("organizationId" text, "invitationId" integer, "isDeleted" boolean DEFAULT false);
CREATE TEMP TABLE brands (id serial, "organizationId" text, "isActive" boolean DEFAULT true, "isDeleted" boolean DEFAULT false);
INSERT INTO billing_accounts VALUES ('a',false,'team'), ('b',false,'free'), ('retired',true,NULL);
INSERT INTO organizations VALUES ('direct','owner','a'), ('linked','owner',NULL),
  ('ambiguous','other',NULL), ('deleted','other',NULL), ('solo','solo',NULL), ('stale','owner_b','b');
INSERT INTO organization_settings VALUES ('direct','team'), ('linked','team'), ('stale','scale');
INSERT INTO billing_account_organizations VALUES
  ('direct','b','LINKED',false), ('linked','a','LINKED',false),
  ('linked','b','DETACHED',false), ('linked','b','LINKED',true),
  ('ambiguous','a','LINKED',false), ('ambiguous','b','LINKED',false),
  ('deleted','retired','LINKED',false);
INSERT INTO members VALUES ('direct','editor'), ('linked','editor');
INSERT INTO users VALUES ('editor','editor@example.test'), ('owner','owner@example.test');
INSERT INTO invitations ("organizationId", email) VALUES
  ('linked','editor@example.test'), ('direct','OWNER@example.test'),
  ('direct','new@example.test'), ('linked','New@example.test'), ('solo','new@example.test');
INSERT INTO invitations VALUES
  ('direct','old@example.test',now(),'pending',NULL,NULL,false), ('linked','canceled@example.test',now()+interval '1 day','canceled',NULL,NULL,false),
  ('direct','revoked@example.test',now()+interval '1 day','pending',now(),NULL,false),
  ('direct','accepted@example.test',now()+interval '1 day','pending',NULL,now(),false),
  ('direct','deleted@example.test',now()+interval '1 day','pending',NULL,NULL,true);
INSERT INTO invitations ("organizationId", email, status) VALUES
  ('linked','handoff@example.test','delivered'), ('direct','sent@example.test','delivered'),
  ('direct','failed@example.test','delivery-failed');
INSERT INTO warmup_accounts SELECT "organizationId", id, false FROM invitations WHERE email = 'handoff@example.test';
INSERT INTO brands ("organizationId") SELECT 'direct' FROM generate_series(1,100);
INSERT INTO brands ("organizationId") VALUES ('linked');
INSERT INTO brands ("organizationId","isActive","isDeleted") VALUES ('linked',false,false), ('linked',true,true);
\i collaboration-usage.sql
SQL
)
printf '%s\n' "$actual" | node -e '
const assert = require("node:assert/strict");
const rows = require("node:fs").readFileSync(0,"utf8").trim().split("\n").map(line => JSON.parse(line));
assert.deepEqual(rows.find(row => row.tier === "team"),
  {tier:"team", brands:101, organizations:2, editors:2, reservedEditors:2, accounts:1});
'
printf '%s\n' "$actual" | bun ../pricing/collaboration-impact.ts | node -e '
const assert = require("node:assert/strict");
const {cohorts,total,at80To100PercentWithInvites,accountsExceedingSeatsIfInvitesAccepted} = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
assert.equal(total,5);
assert.deepEqual(accountsExceedingSeatsIfInvitesAccepted, {free:1});
assert.deepEqual(at80To100PercentWithInvites, {
  "team brands": 1, "team editors": 1, "free organizations": 1,
});
assert.deepEqual(cohorts, {
  "team over brands → scale": 1,
  "free within limits": 1,
  "Unresolved tier or workspace links": 3,
});
'
