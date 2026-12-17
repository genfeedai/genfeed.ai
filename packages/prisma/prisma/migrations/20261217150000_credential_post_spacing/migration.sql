-- NULL inherits the platform default. Zero disables the advisory warning.
ALTER TABLE "credentials" ADD COLUMN "minimumPostGapMinutes" INTEGER;
