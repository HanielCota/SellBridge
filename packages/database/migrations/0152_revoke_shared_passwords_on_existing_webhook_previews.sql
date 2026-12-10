-- Earlier webhook previews already recorded a migration timestamp past the account cleanup.
-- Revoke access issued with the shared credential before dropping its marker columns.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = '"user"'::regclass
      AND attname = 'uses_default_student_password'
      AND NOT attisdropped
  ) THEN
    DELETE FROM "session" AS session
    USING "user" AS student
    WHERE session."user_id" = student."id" AND student."uses_default_student_password";

    DELETE FROM "account" AS account
    USING "user" AS student
    WHERE account."user_id" = student."id"
      AND account."provider_id" = 'credential'
      AND student."uses_default_student_password";

    ALTER TABLE "user"
      DROP COLUMN "must_change_password",
      DROP COLUMN "uses_default_student_password";
  END IF;
END
$$;