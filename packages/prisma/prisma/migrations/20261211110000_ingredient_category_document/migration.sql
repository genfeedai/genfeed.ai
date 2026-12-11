-- LinkedIn document posts (#12855): a PDF is an ingredient of its own category,
-- so the library can store it and a post can carry it.
ALTER TYPE "IngredientCategory" ADD VALUE IF NOT EXISTS 'DOCUMENT';
ALTER TYPE "MetadataExtension" ADD VALUE IF NOT EXISTS 'PDF';
