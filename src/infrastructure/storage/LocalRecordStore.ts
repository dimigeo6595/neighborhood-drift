import type { RecordStore, StoredRecord } from '../../application/ports';

/**
 * RecordStore adapter backed by localStorage.
 * Storage can be unavailable (private mode, sandboxed iframes), so every access is guarded
 * and the game falls back to an in-memory map for the session.
 */
export class LocalRecordStore implements RecordStore {
  private readonly memory = new Map<string, StoredRecord>();
  private static readonly PREFIX = 'neighborhood-drift.best.v1.';

  getBest(trackId: string): StoredRecord | undefined {
    try {
      const raw = localStorage.getItem(LocalRecordStore.PREFIX + trackId);
      if (raw) return JSON.parse(raw) as StoredRecord;
    } catch {
      /* storage unavailable */
    }
    return this.memory.get(trackId);
  }

  saveBest(trackId: string, record: StoredRecord): void {
    this.memory.set(trackId, record);
    try {
      localStorage.setItem(LocalRecordStore.PREFIX + trackId, JSON.stringify(record));
    } catch {
      /* storage unavailable: keep the in-memory copy */
    }
  }
}
