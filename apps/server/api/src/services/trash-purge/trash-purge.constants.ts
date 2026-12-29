/**
 * How long after the trash purge claimed an item (`storagePurgedAt`) it may
 * still be deleting its files: up to four keys, three tries of 15 seconds each,
 * with room to spare. Files written for the item before then can be lost.
 */
export const TRASH_PURGE_DELETE_WINDOW_MS = 10 * 60 * 1000;
