import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StudySpaceService } from './StudySpaceService';
import { OfflineQueue, OfflineOp } from './OfflineQueue';
import * as supabaseLib from '@/lib/supabase';
import * as indexedDbLib from '@/lib/indexeddb';
import { DeskItem, DrawingStroke, StudySpace } from '@/types/studyspace';

function createMemoryIdb() {
  let seq = 1;
  const rows: OfflineOp[] = [];
  return {
    rows,
    db: {
      add: vi.fn(async (_store: string, op: Omit<OfflineOp, 'id'>) => {
        const id = seq++;
        rows.push({ ...op, id });
        return id;
      }),
      getAll: vi.fn(async () => [...rows]),
      delete: vi.fn(async (_store: string, id: number) => {
        const idx = rows.findIndex((r) => r.id === id);
        if (idx >= 0) rows.splice(idx, 1);
      }),
    },
  };
}

describe('StudySpaceService Cloud Error Reporting & OfflineQueue Sync', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const sampleSpace: StudySpace = {
    id: '00000000-0000-0000-0000-000000000101',
    name: 'Giải tích 2',
    subject: 'Toán học',
    description: '',
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    items: [],
    threads: [],
  };

  const sampleItem: DeskItem = {
    id: '00000000-0000-0000-0000-000000000201',
    type: 'book',
    title: 'Giáo trình Giải tích',
    x: 100,
    y: 120,
    rotation: 0,
    scale: 1,
    zIndex: 10,
    pageCount: 1,
    currentPageIndex: 0,
    pages: [{ id: 'p-1', pageNumber: 1, title: 'Chương 1', text: 'Tích phân bội' }],
  };

  const sampleStroke: DrawingStroke = {
    id: '00000000-0000-0000-0000-000000000301',
    points: [{ x: 10, y: 10 }, { x: 20, y: 20 }],
    color: '#16A34A',
    width: 3,
    isHighlighter: false,
  };

  it('saveSpace throws when Supabase returns an error instead of silently swallowing it', async () => {
    const mockUpsert = vi.fn().mockResolvedValue({ error: { message: 'RLS denied' } });
    vi.spyOn(supabaseLib, 'getSupabase').mockReturnValue({
      from: () => ({ upsert: mockUpsert }),
    } as any);

    await expect(StudySpaceService.saveSpace(sampleSpace, 'user-1')).rejects.toThrow('RLS denied');
  });

  it('upsertItems throws when desk_documents or document_pages returns an error', async () => {
    const docErrorMock = vi.fn().mockResolvedValue({ error: { message: 'desk_documents write failed' } });
    vi.spyOn(supabaseLib, 'getSupabase').mockReturnValue({
      from: () => ({ upsert: docErrorMock }),
    } as any);

    await expect(StudySpaceService.upsertItems(sampleSpace.id, [sampleItem])).rejects.toThrow(
      'desk_documents write failed'
    );

    const pageErrorMock = vi.fn().mockResolvedValue({ error: { message: 'document_pages timeout' } });
    vi.spyOn(supabaseLib, 'getSupabase').mockReturnValue({
      from: (table: string) => ({
        upsert: table === 'desk_documents' ? vi.fn().mockResolvedValue({ error: null }) : pageErrorMock,
      }),
    } as any);

    await expect(StudySpaceService.upsertItems(sampleSpace.id, [sampleItem])).rejects.toThrow(
      'document_pages timeout'
    );
  });

  it('saveStrokes and saveThreads throw on Supabase errors and skip empty arrays', async () => {
    const upsertSpy = vi.fn().mockResolvedValue({ error: { message: 'network error' } });
    vi.spyOn(supabaseLib, 'getSupabase').mockReturnValue({
      from: () => ({ upsert: upsertSpy }),
    } as any);

    await StudySpaceService.saveStrokes(sampleSpace.id, [], 'user-1');
    await StudySpaceService.saveThreads(sampleSpace.id, []);
    expect(upsertSpy).not.toHaveBeenCalled();

    await expect(StudySpaceService.saveStrokes(sampleSpace.id, [sampleStroke], 'user-1')).rejects.toThrow(
      'network error'
    );
    await expect(
      StudySpaceService.saveThreads(sampleSpace.id, [
        {
          id: '00000000-0000-0000-0000-000000000401',
          sourceItemId: sampleItem.id,
          sourcePageNumber: 1,
          selectedText: 'Định lý',
          targetStickyId: sampleItem.id,
          question: 'Giải thích?',
          answer: 'Đây là lời giải',
          createdAt: '2026-11-29T00:00:00.000Z',
        },
      ])
    ).rejects.toThrow('network error');
  });

  it('OfflineQueue deduplicates by dedupeKey, flushes with onConflict, and clears by spaceId', async () => {
    const mem = createMemoryIdb();
    vi.spyOn(indexedDbLib, 'getIDB').mockResolvedValue(mem.db as any);

    await StudySpaceService.enqueueOfflineSync(
      { ...sampleSpace, name: 'Tên cũ' },
      [sampleItem],
      new Set<string>(),
      [sampleStroke],
      'user-1'
    );
    await StudySpaceService.enqueueOfflineSync(
      { ...sampleSpace, name: 'Tên mới nhất' },
      [sampleItem],
      new Set<string>(),
      [sampleStroke],
      'user-1'
    );

    const spaceOps = mem.rows.filter((r) => r.table === 'study_spaces');
    expect(spaceOps).toHaveLength(1);
    expect(spaceOps[0].payload.name).toBe('Tên mới nhất');

    const upsertCalls: Array<{ table: string; options: any }> = [];
    vi.spyOn(supabaseLib, 'getSupabase').mockReturnValue({
      from: (table: string) => ({
        upsert: vi.fn(async (_payload: any, options?: any) => {
          upsertCalls.push({ table, options });
          return { error: null };
        }),
      }),
    } as any);

    const flushRes = await OfflineQueue.flush();
    expect(flushRes.done).toBe(4);
    expect(flushRes.failed).toBe(0);
    expect(mem.rows).toHaveLength(0);

    const pageCall = upsertCalls.find((c) => c.table === 'document_pages');
    expect(pageCall?.options).toEqual({ onConflict: 'document_id,page_number' });

    await StudySpaceService.enqueueOfflineSync(sampleSpace, [sampleItem], new Set<string>(), [], 'user-1');
    expect(mem.rows.length).toBeGreaterThan(0);
    await OfflineQueue.clearForSpace(sampleSpace.id);
    expect(mem.rows).toHaveLength(0);
  });
});
