-- Pin each film to the style it was created with. Existing films keep the
-- style their seasonal preset named before the animated style shipped.
ALTER TABLE "event_films" ADD COLUMN "styleKey" TEXT;

UPDATE "event_films"
SET "styleKey" = CASE
  WHEN "filmType" = 'kids' THEN 'story-film-style-paper-cut'
  ELSE 'story-film-style-watercolor'
END;

ALTER TABLE "event_films"
  ALTER COLUMN "styleKey" SET DEFAULT 'story-film-style-animated',
  ALTER COLUMN "styleKey" SET NOT NULL;
