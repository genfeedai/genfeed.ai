#!/usr/bin/env bash
# Run with standard PG connection variables. All fixtures are session-local.
set -euo pipefail
cd "$(dirname "$0")"
actual=$(psql -XqAt -v ON_ERROR_STOP=1 <<'SQL'
SET search_path TO pg_temp, pg_catalog;
CREATE TEMP TABLE organizations (id text, "userId" text, "billingAccountId" text, "isDeleted" boolean DEFAULT false);
CREATE TEMP TABLE organization_settings ("organizationId" text, "subscriptionTier" text);
CREATE TEMP TABLE billing_accounts (id text, "isDeleted" boolean);
CREATE TEMP TABLE billing_account_organizations ("organizationId" text, "billingAccountId" text, status text, "isDeleted" boolean DEFAULT false);
CREATE TEMP TABLE members ("organizationId" text, "userId" text, "isActive" boolean DEFAULT true, "isDeleted" boolean DEFAULT false);
CREATE TEMP TABLE brands (id serial, "organizationId" text, "isActive" boolean DEFAULT true, "isDeleted" boolean DEFAULT false);
INSERT INTO billing_accounts VALUES ('a',false), ('b',false), ('retired',true);
INSERT INTO organizations VALUES ('direct','owner','a'), ('linked','owner',NULL),
  ('ambiguous','other',NULL), ('deleted','other',NULL), ('solo','solo',NULL);
INSERT INTO organization_settings VALUES ('direct','team'), ('linked','team');
INSERT INTO billing_account_organizations VALUES
  ('direct','b','LINKED',false), ('linked','a','LINKED',false),
  ('linked','b','DETACHED',false), ('linked','b','LINKED',true),
  ('ambiguous','a','LINKED',false), ('ambiguous','b','LINKED',false),
  ('deleted','retired','LINKED',false);
INSERT INTO members VALUES ('direct','editor'), ('linked','editor');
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
  {tier:"team", brands:101, organizations:2, editors:2, accounts:1});
'
printf '%s\n' "$actual" | bun ../pricing/collaboration-impact.ts | node -e '
const assert = require("node:assert/strict");
const {cohorts,total} = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
assert.equal(total,4);
assert.deepEqual(cohorts, {
  "team over brands → scale": 1,
  "free within limits": 1,
  "Unresolved tier or workspace links": 2,
});
'
