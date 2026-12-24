import { initializeRuntime } from '../bootstrap';
import { prisma } from '../db';
import { logger } from '../logger';
import { runtime } from '../state';

async function main() {
  const archive = await initializeRuntime();
  logger.info('seed_completed', {
    dbOnline: runtime.dbOnline,
    archiveCollections: archive.collectionCounts(),
    dirty: archive.meta.dirty,
  });
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
