-- Notice e-mails come back off by default (07/12/2026): every e-mail choice saved before then
-- predates the switch leaving the screen, so nobody gets e-mail again without turning it on.
DELETE FROM "notification_preferences" WHERE "channel" = 'email';
