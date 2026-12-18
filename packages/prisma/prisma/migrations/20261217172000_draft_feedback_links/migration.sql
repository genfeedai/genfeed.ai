CREATE TABLE "draft_feedback_links" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "brandId" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "draftUpdatedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "feedback" TEXT,
  "submittedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  FOREIGN KEY ("postId", "organizationId", "brandId")
    REFERENCES "posts" ("id", "organizationId", "brandId") ON DELETE CASCADE ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX "draft_feedback_links_organizationId_brandId_postId_idx"
  ON "draft_feedback_links" ("organizationId", "brandId", "postId");
