import { getIDB } from '@/lib/indexeddb';
import { getSupabase } from '@/lib/supabase';

export interface OfflineOp {
  id?: number;
  table: 'study_spaces' | 'desk_documents' | 'document_pages' | 'desk_drawings' | 'inteline_threads';
  action: 'upsert' | 'delete';
  payload: any;
  onConflict?: string;
  dedupeKey?: string;
  spaceId?: string;
  timestamp: number;
}

const UPSERT_TABLE_ORDER: Record<OfflineOp['table'], number> = {
  study_spaces: 0,
  desk_documents: 1,
  document_pages: 2,
  desk_drawings: 3,
  inteline_threads: 4,
};

function isUnrecoverableUuidError(err: any): boolean {
  const code = err?.code;
  const msg = String(err?.message || '').toLowerCase();
  return code === '22P02' || msg.includes('invalid input syntax for type uuid');
}

export class OfflineQueue {
  private static isFlushing = false;

  static async enqueue(op: Omit<OfflineOp, 'timestamp'>): Promise<void> {
    const db = await getIDB();
    if (!db) return;

    try {
      if (op.dedupeKey) {
        const existingOps: OfflineOp[] = await db.getAll('offline_ops');
        for (const existing of existingOps) {
          if (existing.dedupeKey === op.dedupeKey && existing.id !== undefined) {
            await db.delete('offline_ops', existing.id);
          }
        }
      }
      await db.add('offline_ops', {
        ...op,
        timestamp: Date.now(),
      });
    } catch (err) {
      console.warn('Lỗi ghi vào offline queue:', err);
    }
  }

  /** Kiểm tra xem bàn học còn tác vụ chưa đồng bộ trong OfflineQueue hay không */
  static async hasPendingForSpace(spaceId: string): Promise<boolean> {
    if (!spaceId) return false;
    const db = await getIDB();
    if (!db) return false;
    try {
      const ops: OfflineOp[] = await db.getAll('offline_ops');
      return ops.some((op) => op.spaceId === spaceId);
    } catch {
      return false;
    }
  }

  /** Xóa toàn bộ tác vụ chờ của một bàn học sau khi đã đồng bộ trực tiếp thành công */
  static async clearForSpace(spaceId: string): Promise<void> {
    if (!spaceId) return;
    const db = await getIDB();
    if (!db) return;

    try {
      const ops: OfflineOp[] = await db.getAll('offline_ops');
      for (const op of ops) {
        if (op.spaceId === spaceId && op.id !== undefined) {
          await db.delete('offline_ops', op.id);
        }
      }
    } catch (err) {
      console.warn('Lỗi dọn offline queue:', err);
    }
  }

  static async flush(): Promise<{ done: number; failed: number }> {
    if (this.isFlushing) return { done: 0, failed: 0 };
    this.isFlushing = true;

    const db = await getIDB();
    const supabase = getSupabase();

    if (!db || !supabase) {
      this.isFlushing = false;
      return { done: 0, failed: 0 };
    }

    let done = 0;
    let failed = 0;

    try {
      const ops: OfflineOp[] = await db.getAll('offline_ops');
      if (!ops || ops.length === 0) {
        this.isFlushing = false;
        return { done: 0, failed: 0 };
      }

      // Đảm bảo thứ tự phụ thuộc khóa ngoại: study_spaces -> desk_documents -> document_pages -> drawings/threads
      const sortedOps = [...ops].sort((a, b) => {
        const orderA =
          a.action === 'delete'
            ? 10 - (UPSERT_TABLE_ORDER[a.table] ?? 0)
            : (UPSERT_TABLE_ORDER[a.table] ?? 0);
        const orderB =
          b.action === 'delete'
            ? 10 - (UPSERT_TABLE_ORDER[b.table] ?? 0)
            : (UPSERT_TABLE_ORDER[b.table] ?? 0);
        if (orderA !== orderB) return orderA - orderB;
        return (a.id ?? 0) - (b.id ?? 0);
      });

      for (const op of sortedOps) {
        try {
          if (op.action === 'upsert') {
            const tableRef = supabase.from(op.table) as any;
            const { error } = op.onConflict
              ? await tableRef.upsert(op.payload, { onConflict: op.onConflict })
              : await tableRef.upsert(op.payload);
            if (error) throw error;
          } else if (op.action === 'delete') {
            const { error } = await (supabase.from(op.table) as any).delete().eq('id', op.payload.id);
            if (error) throw error;
          }

          if (op.id !== undefined) {
            await db.delete('offline_ops', op.id);
          }
          done++;
        } catch (err) {
          console.warn(`Lỗi đồng bộ op ${op.id} lên ${op.table}:`, err);
          if (isUnrecoverableUuidError(err) && op.id !== undefined) {
            // Dọn bản ghi legacy hỏng định dạng UUID để tránh chặn hàng đợi vĩnh viễn
            await db.delete('offline_ops', op.id);
          }
          failed++;
        }
      }
    } catch (err) {
      console.warn('Lỗi xử lý flush offline queue:', err);
    } finally {
      this.isFlushing = false;
    }

    return { done, failed };
  }

  static initAutoFlush(onFlushed?: (result: { done: number; failed: number }) => void): () => void {
    if (typeof window === 'undefined') return () => {};

    const handleOnline = async () => {
      const result = await OfflineQueue.flush();
      onFlushed?.(result);
    };

    window.addEventListener('online', handleOnline);

    // Initial flush if already online
    if (navigator.onLine) {
      void OfflineQueue.flush().then((result) => onFlushed?.(result));
    }

    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }
}
