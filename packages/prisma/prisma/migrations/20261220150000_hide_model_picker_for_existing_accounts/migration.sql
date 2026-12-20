-- Model pickers are hidden unless a person turns on "Choose models myself" in
-- Settings > Personal (issue #13961). Accounts created before 8 October 2026
-- had the setting on by the old default, so turn it off once for everyone.
-- Anyone can turn it back on, and nothing turns it off again. Only this column
-- changes: `updatedAt` stays as it was.
UPDATE "settings" SET "isAdvancedMode" = false WHERE "isAdvancedMode" = true;
