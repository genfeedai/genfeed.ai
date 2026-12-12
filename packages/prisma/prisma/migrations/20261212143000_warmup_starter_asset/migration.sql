-- Private starters belong to the brand without occupying a kit slot or entering prompts.
ALTER TYPE "AssetCategory" ADD VALUE IF NOT EXISTS 'WARMUP_STARTER';
