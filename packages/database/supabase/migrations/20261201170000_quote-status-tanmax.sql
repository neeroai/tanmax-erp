ALTER TYPE "quoteStatus" ADD VALUE IF NOT EXISTS 'Measuring';
ALTER TYPE "quoteStatus" ADD VALUE IF NOT EXISTS 'Technical Exception';
ALTER TYPE "quoteStatus" ADD VALUE IF NOT EXISTS 'Approved';
ALTER TYPE "quoteStatus" ADD VALUE IF NOT EXISTS 'Viewed';
ALTER TYPE "quoteStatus" ADD VALUE IF NOT EXISTS 'Accepted';
ALTER TYPE "quoteStatus" ADD VALUE IF NOT EXISTS 'Discard Requested';
