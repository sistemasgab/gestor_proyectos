CREATE TABLE "activityLog" (
  "id" TEXT PRIMARY KEY,
  "actorId" TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "action" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "activityLog_entityType_entityId_createdAt_idx"
  ON "activityLog" ("entityType", "entityId", "createdAt");

-- Both the native email flow and admin issuance insert here. Serialize on the
-- target, even when there is no existing verification row to lock.
CREATE FUNCTION rotate_password_reset_token() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id = NEW.value FOR UPDATE;
  DELETE FROM verification WHERE value = NEW.value AND identifier LIKE 'reset-password:%';
  RETURN NEW;
END;
$$;
CREATE TRIGGER rotate_password_reset_token BEFORE INSERT ON verification
  FOR EACH ROW WHEN (NEW.identifier LIKE 'reset-password:%')
  EXECUTE FUNCTION rotate_password_reset_token();
