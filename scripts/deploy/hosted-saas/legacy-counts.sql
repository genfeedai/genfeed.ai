-- source_posts
SELECT count(*) total, count(*) FILTER (WHERE NOT "isDeleted") live,
  count(*) FILTER (WHERE "isDeleted") deleted FROM source_posts

-- brand
WITH threads AS (
  SELECT t."isDeleted" deleted, t."isLegacyBrandFallbackEligible" flagged,
    t."brandId" IS NOT NULL branded, "legacyBrandFallbackCount" n,
    "legacyBrandFallbackLastUsedAt" used, t."createdAt" created,
    CASE WHEN "legacyBrandFallbackLastSource" IN ('legacy_execution_policy','legacy_message_history','legacy_organization_only')
      THEN "legacyBrandFallbackLastSource" WHEN "legacyBrandFallbackLastSource" IS NULL THEN 'none' ELSE 'other' END src,
    "legacyBrandFallbackLastBrandId" IS NOT NULL last_brand,
    "legacyBrandFallbackLastBrandId" IS NOT NULL AND b.id IS NULL dangling,
    EXISTS (SELECT FROM agent_messages m WHERE m."organizationId"=t."organizationId"
      AND m."threadId"=t.id AND NOT m."isDeleted" AND m."brandId" IS NOT NULL) history
  FROM agent_threads t LEFT JOIN brands b ON b.id=t."legacyBrandFallbackLastBrandId"
    AND b."organizationId"=t."organizationId" AND NOT b."isDeleted"
), buckets AS (
  SELECT *, flagged AND NOT branded AND n<20 eligible,
    CASE WHEN n=0 THEN 'unused' WHEN n<20 THEN 'below_cap' ELSE 'capped' END bucket FROM threads
)
SELECT deleted,flagged,branded,bucket,history,src,last_brand,count(*) total,
  count(*) FILTER (WHERE eligible) reachable,
  count(*) FILTER (WHERE n>0 AND NOT eligible) former,
  count(*) FILTER (WHERE dangling) dangling,coalesce(sum(n),0) uses,
  to_char(min(created),'YYYY-MM') oldest, to_char(max(used),'YYYY-MM') last_use
FROM buckets GROUP BY GROUPING SETS ((),(deleted),(deleted,flagged,branded,bucket,history),(deleted,src,last_brand))

-- artifacts
WITH messages AS (
  SELECT m."isDeleted" deleted,"isLegacyArtifactReferenceEligible" flagged,
    "legacyArtifactReferenceReadCount" n,"artifactReferenceEligibleReadCount" reads,
    "legacyArtifactReferenceLastUsedAt" used,m."createdAt" created,
    CASE WHEN "legacyArtifactReferenceLastSource" IN ('ui-action-content-id','ui-action-ingredient-id','unresolved-presentation-only')
      THEN "legacyArtifactReferenceLastSource" WHEN "legacyArtifactReferenceLastSource" IS NULL THEN 'none' ELSE 'other' END src,
    refs.typed,refs.valid,targets.*
  FROM agent_messages m
  CROSS JOIN LATERAL (
    SELECT count(*)>0 typed, coalesce(bool_or(r->>'organizationId'=m."organizationId"
      AND r->>'recordId' ~ '[^[:space:]]'),false) valid
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof("artifactReferences")='array' THEN "artifactReferences" ELSE '[]' END) r
    WHERE r->>'kind' IN ('article','asset','ingredient','newsletter','post') AND r->>'serializer'=r->>'kind'
      AND jsonb_typeof(r->'recordId')='string' AND jsonb_typeof(r->'organizationId')='string'
  ) refs
  CROSS JOIN LATERAL (
    SELECT count(*) candidates, count(*) FILTER (WHERE part=0) content,
      count(*) FILTER (WHERE part>0) ingredient, count(*) FILTER (WHERE i.id IS NULL) missing,
      count(*) FILTER (WHERE i."isDeleted" OR i.status='FAILED') unavailable
    FROM (
      SELECT DISTINCT ON (target) target,part FROM (
        SELECT v #>> '{}' target, ord,part
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(m.metadata->'uiActions')='array'
          THEN m.metadata->'uiActions' ELSE '[]' END) WITH ORDINALITY a(action,ord)
        CROSS JOIN LATERAL (
          SELECT action->'contentId' v,0 part UNION ALL
          SELECT item->'id',idx FROM jsonb_array_elements(CASE WHEN jsonb_typeof(action->'ingredients')='array'
            THEN action->'ingredients' ELSE '[]' END) WITH ORDINALITY x(item,idx)
        ) ids WHERE jsonb_typeof(v)='string' AND v<>'""' ORDER BY ord,part LIMIT 20
      ) first_twenty ORDER BY target,ord DESC,part DESC
    ) c LEFT JOIN ingredients i ON i.id=c.target AND i."organizationId"=m."organizationId"
  ) targets
), buckets AS (
  SELECT *, CASE WHEN n=0 THEN 'unused' WHEN n<20 THEN 'below_cap' ELSE 'capped' END bucket FROM messages
)
SELECT deleted,flagged,typed,valid,bucket,src,count(*) total,
  count(*) FILTER (WHERE flagged AND NOT typed AND n<20) reachable,
  count(*) FILTER (WHERE n>0 AND NOT flagged) former,
  count(*) FILTER (WHERE candidates=0) no_candidates,
  coalesce(sum(content),0) content,coalesce(sum(ingredient),0) ingredient,
  coalesce(sum(missing),0) missing,coalesce(sum(unavailable),0) unavailable,
  coalesce(sum(n),0) uses,coalesce(sum(reads),0) reads,
  to_char(min(created),'YYYY-MM') oldest,to_char(max(used),'YYYY-MM') last_use
FROM buckets GROUP BY GROUPING SETS ((),(deleted),(deleted,flagged,typed,valid,bucket),(deleted,src))

-- grants
-- Retained outbound events lack the original period, plan and invoice relationship.
-- Use only unambiguous initial-grant metadata as evidence. Delivery state is not a billing retry.
WITH grants AS (
  SELECT "organizationId" org,"referenceType" kind,"referenceId" ref,source,"createdAt" stamp,
    metadata->>'stripeSubscriptionId' sub,metadata->>'stripeInvoiceId' invoice,
    metadata->>'periodStart' lo,metadata->>'periodEnd' hi,metadata->>'billingReason' reason
  FROM credit_transactions WHERE NOT "isDeleted"
    AND "referenceType" IN ('stripe-subscription:initial-grant','stripe-invoice:subscription-grant')
), tenants AS (
  SELECT "stripeSubscriptionId" sub,min("organizationId") org
  FROM subscriptions WHERE NOT "isDeleted" GROUP BY 1 HAVING count(DISTINCT "organizationId")=1
), initial AS (
  SELECT org,sub,min(nullif(invoice,'')) invoice,min(nullif(source,'credits-subscription')) source,
    min(lo) lo,min(hi) hi
  FROM grants WHERE reason='subscription_create' GROUP BY org,sub HAVING count(*)=1
), events AS (
  SELECT id,"isDeleted" deleted,"occurredAt" occurred,type='subscription.payment_succeeded' paid,
    payload::jsonb#>>'{data,objectId}' object_id
  FROM system_event_webhooks WHERE type IN ('subscription.created','subscription.payment_succeeded')
), evidence AS (
  SELECT e.*,t.org,t.sub,g.invoice,g.source,g.lo,g.hi
  FROM events e LEFT JOIN tenants t ON e.object_id=t.sub
  LEFT JOIN initial g USING(org,sub) WHERE NOT paid
  UNION ALL
  -- Invoice events do not store the billing reason. Only a unique initial invoice proves it.
  SELECT e.*,t.org,t.sub,g.invoice,g.source,g.lo,g.hi
  FROM events e JOIN (SELECT *,count(*) OVER (PARTITION BY invoice) n FROM initial) g
    ON g.invoice=e.object_id AND g.n=1 JOIN tenants t USING(org,sub) WHERE paid
), checked AS (
  SELECT e.id,e.deleted,e.occurred,e.paid,
    e.org IS NULL OR e.invoice IS NULL OR e.source IS NULL OR e.lo IS NULL OR e.hi IS NULL incomplete,
    bool_or(g.kind='stripe-subscription:initial-grant') canonical,
    bool_or(g.kind='stripe-invoice:subscription-grant' AND g.ref='stripe-invoice:'||e.invoice) exact,
    bool_or(g.kind='stripe-invoice:subscription-grant' AND g.source=e.source
      AND g.utc>=e.lo AND g.utc<e.hi) period, max(g.stamp) latest
  FROM evidence e LEFT JOIN (
    SELECT *,to_char(stamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') utc FROM grants
  ) g ON g.org=e.org AND (g.kind='stripe-subscription:initial-grant' AND g.ref='stripe-subscription:'||e.sub
    OR g.kind='stripe-invoice:subscription-grant' AND g.reason IS DISTINCT FROM 'subscription_cycle'
      AND (g.ref='stripe-invoice:'||e.invoice OR g.source=e.source AND g.utc>=e.lo AND g.utc<e.hi))
  GROUP BY e.id,e.deleted,e.occurred,e.paid,5
), classified AS (
  SELECT *,CASE WHEN canonical AND (exact OR period) THEN 'canonical_plus_legacy'
    WHEN canonical THEN 'canonical' WHEN exact AND period THEN 'both'
    WHEN exact THEN 'invoice' WHEN period THEN 'period'
    WHEN incomplete THEN 'insufficient'
    ELSE 'neither' END protection FROM checked
)
SELECT deleted,paid,protection,count(*) total,to_char(min(occurred),'YYYY-MM') oldest,
  to_char(max(occurred),'YYYY-MM') newest_event,to_char(max(latest),'YYYY-MM') newest_grant
FROM classified GROUP BY GROUPING SETS ((),(deleted),(deleted,paid,protection))

-- runs
-- Structural checks of the stored envelope only. The serialized client response is a different contract.
WITH runs AS (
  SELECT "isDeleted" deleted,"updatedAt" stamp,config c,config->'scenePipeline' pipe,
    CASE WHEN contract IN ('brand-remix-run','storyboard-run') THEN contract WHEN contract IS NULL THEN 'missing' ELSE 'other' END stored,
    CASE WHEN config->>'contract' IN ('brand-remix-run','storyboard-run') THEN config->>'contract'
      WHEN config->>'contract' IS NULL THEN 'missing' ELSE 'other' END embedded,
    contract IS DISTINCT FROM config->>'contract' mismatch,
    CASE WHEN status IN ('pending','running','completed','failed') THEN status WHEN status IS NULL THEN 'missing' ELSE 'other' END status,
    CASE WHEN phase IN ('prefilled','generating','partially_ready','ready_for_review','in_review','approved','paid_draft_creating','paid_draft_ready','failed')
      THEN phase WHEN phase IS NULL THEN 'missing' ELSE 'other' END phase
  FROM content_runs
), shapes AS (
  SELECT *,c?'scenePipeline' camel,c?'scene_pipeline' snake,
    CASE WHEN jsonb_typeof(c)<>'object' OR mismatch OR c?'scene_pipeline'
        OR pipe IS NOT NULL AND jsonb_typeof(pipe)<>'object' THEN 'malformed'
      WHEN embedded='other' THEN 'other'
      WHEN pipe IS NOT NULL AND NOT (pipe ?& ARRAY['version','language','state','cancellationGeneration','scenes','receipts','replacedAssetIds'])
        OR embedded='missing' OR NOT (c ?& ARRAY['version','revision','sourceSnapshot'])
        OR embedded='brand-remix-run' AND NOT (c ?& ARRAY['phase','draft','readiness','recipeVersion'])
        OR embedded='storyboard-run' AND NOT (c ?& ARRAY['state','plan','clientRequestId','createdByUserId','submittedInputHash']) THEN 'incomplete'
      WHEN c->'version'<>'1' OR jsonb_typeof(c->'revision')<>'number' OR NOT (c->>'revision' ~ '^[1-9][0-9]*$')
        OR jsonb_typeof(c->'sourceSnapshot')<>'object'
        OR pipe IS NOT NULL AND (pipe->'version'<>'1' OR jsonb_typeof(pipe->'scenes')<>'object'
          OR jsonb_typeof(pipe->'receipts')<>'array' OR jsonb_typeof(pipe->'replacedAssetIds')<>'array')
        OR embedded='brand-remix-run' AND (phase IN ('missing','other') OR c->'recipeVersion'<>'1'
          OR jsonb_typeof(c->'draft')<>'object' OR coalesce(c#>>'{readiness,state}','') NOT IN ('ready','degraded','blocked'))
        OR embedded='storyboard-run' AND (jsonb_typeof(c->'plan')<>'object'
          OR coalesce(c->>'submittedInputHash','') !~ '^[a-f0-9]{64}$'
          OR coalesce(c->>'state','') NOT IN ('planning','awaiting_analysis','analysing','storyboard','approved',
            'quoted','generating','assembling','ready','partial_failure','cancelled','blocked'))
        THEN 'malformed' ELSE 'valid_envelope' END shape,
    pipe->>'state' IN ('analysing','generating','assembling') active,
    pipe @? '$.scenes.*.*.state ? (@ == "claimed" || @ == "submitted")' inflight,
    stamp < now() AT TIME ZONE 'UTC' - interval '15 minutes' stalled
  FROM runs
)
SELECT deleted,stored,embedded,mismatch,status,phase,shape,camel,snake,count(*) total,
  count(*) FILTER (WHERE active OR inflight OR status IN ('running','pending')) in_flight,
  count(*) FILTER (WHERE embedded='brand-remix-run' AND jsonb_typeof(pipe->'operation')='object'
    AND jsonb_typeof(pipe->'quote')='object'
    AND NOT (c ?| ARRAY['review','reviewClaim']) AND (pipe->>'state'='partial_failure'
      OR pipe->>'state'='cancelled' AND (NOT inflight OR stalled) OR active AND stalled)) resumable_candidates,
  to_char(max(stamp),'YYYY-MM') newest_update
FROM shapes GROUP BY GROUPING SETS ((),(deleted),(deleted,stored,embedded,mismatch,status,phase,shape,camel,snake))

-- posts
WITH classified AS (
  SELECT "isDeleted" deleted,
    CASE WHEN status IN ('public','private','unlisted','draft','scheduled','processing','pending','failed') THEN status
      WHEN status IS NULL THEN 'missing' ELSE 'invalid' END stored,
    CASE WHEN "targetExecutionState" IN ('draft','scheduled','paused','cancelled','publishing','published','failed','skipped')
      THEN "targetExecutionState" WHEN "targetExecutionState" IS NULL THEN 'missing' ELSE 'invalid' END state,
    CASE WHEN visibility IN ('public','private','unlisted') THEN visibility WHEN visibility IS NULL THEN 'missing' ELSE 'invalid' END audience,
    coalesce(source='extension' AND "targetSettings"#>'{extensionCapture,version}'='1',false) capture,
    coalesce("targetExecutionState"='published' AND "externalId"<>'' AND "publicationDate" IS NULL AND "publishedAt" IS NULL,false) held
  FROM posts
), projected AS (
  SELECT *,CASE WHEN held OR state IN ('missing','invalid','draft') THEN 'draft'
    WHEN state='publishing' THEN 'processing' WHEN state='failed' THEN 'failed'
    WHEN state='published' THEN CASE WHEN audience IN ('private','unlisted') THEN audience ELSE 'public' END
    ELSE 'scheduled' END projected
  FROM classified
)
SELECT deleted,stored,state,audience,capture,held,projected,count(*) total,
  count(*) FILTER (WHERE 'missing' IN (stored,state,audience)) missing,
  count(*) FILTER (WHERE 'invalid' IN (stored,state,audience)) invalid,
  count(*) FILTER (WHERE stored<>projected) inconsistent,
  count(*) FILTER (WHERE projected='scheduled' OR held OR state='published' AND audience IN ('missing','invalid')) ambiguous
FROM projected GROUP BY GROUPING SETS ((),(deleted),(deleted,stored,state,audience,capture,held,projected))
