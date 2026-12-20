-- Workspaces AI agents register without an email, with the proof the person
-- claims them with later.
CREATE TABLE "agent_signups" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT,
    "claimTokenHash" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_signups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_signups_userId_key" ON "agent_signups"("userId");
CREATE UNIQUE INDEX "agent_signups_claimTokenHash_key" ON "agent_signups"("claimTokenHash");
CREATE INDEX "agent_signups_ipHash_createdAt_idx" ON "agent_signups"("ipHash", "createdAt");
CREATE INDEX "agent_signups_expiresAt_idx" ON "agent_signups"("expiresAt");
