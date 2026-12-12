-- Pin each film to the style it was created with. New films get the animated
-- style; existing films keep the style their seasonal preset named before the
-- animated style shipped.
ALTER TABLE "event_films"
  ADD COLUMN "styleKey" TEXT NOT NULL DEFAULT 'story-film-style-animated';

UPDATE "event_films"
SET "styleKey" = CASE
  WHEN "filmType" = 'kids' THEN 'story-film-style-paper-cut'
  ELSE 'story-film-style-watercolor'
END;
