import { ensureTestDatabaseReady } from './bootstrapDb.js';

export async function setup(): Promise<void> {
  await ensureTestDatabaseReady();
}
