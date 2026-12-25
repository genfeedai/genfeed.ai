-- Bind running turns and remote control to the login that opened them.
ALTER TABLE "agent_devices" ADD COLUMN "remoteApiKeyId" TEXT;
ALTER TABLE "agent_turn_claims" ADD COLUMN "apiKeyId" TEXT;
