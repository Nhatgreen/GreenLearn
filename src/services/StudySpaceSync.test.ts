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

  it('normalizes legacy non-UUID IDs, strips null bytes, omits page id, and flushes OfflineQueue in FK order', async () => {
    const legacySpace: StudySpace = {
      ...sampleSpace,
      id: 'space-ai-math',
      name: 'Môn\u0000 toán',
      items: [
        {
          id: 'sticky-1700000001',
          type: 'sticky_note',
          title: 'Ghi\u0000 chú',
          x: 10.6,
          y: 20.4,
          rotation: 0,
          scale: 1,
          zIndex: 15.7 as any,
          pageCount: 1,
          currentPageIndex: 0,
          stickyText: 'BÀI 14\u0000: PHÉP CHIẾU',
          pages: [],
        },
        {
          ...sampleItem,
          id: 'doc-book-1700000002',
          title: 'SGK\u0000 Toán 11',
          pages: [
            { id: '00000000-0000-4000-8000-000000000901', pageNumber: 1, title: 'T1', text: 'Nội dung 1' },
            { id: 'p-1700000002-1', pageNumber: 2, title: 'T2\u0000', text: 'Nội\u0000 dung 2' },
          ],
        },
      ],
    };

    const capturedPayloads: Array<{ table: string; payload: any }> = [];
    vi.spyOn(supabaseLib, 'getSupabase').mockReturnValue({
      from: (table: string) => ({
        upsert: vi.fn(async (payload: any) => {
          capturedPayloads.push({ table, payload });
          return { error: null };
        }),
      }),
    } as any);

    await StudySpaceService.saveSpace(legacySpace, '00000000-0000-4000-8000-000000000010');
    await StudySpaceService.upsertItems(legacySpace.id, legacySpace.items);

    const spaceCall = capturedPayloads.find((c) => c.table === 'study_spaces');
    const docCall = capturedPayloads.find((c) => c.table === 'desk_documents');
    const pageCall = capturedPayloads.find((c) => c.table === 'document_pages');

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(spaceCall?.payload.id).toMatch(uuidRegex);
    expect(spaceCall?.payload.name).toBe('Môn toán');
    expect(docCall?.payload).toHaveLength(2);
    expect(docCall?.payload[0].id).toMatch(uuidRegex);
    expect(docCall?.payload[0].space_id).toBe(spaceCall?.payload.id);
    expect(docCall?.payload[0].z_index).toBe(16);
    expect(docCall?.payload[0].sticky_text).toBe('BÀI 14: PHÉP CHIẾU');
    expect(docCall?.payload[1].title).toBe('SGK Toán 11');

    // Tất cả batch document_pages phải có cùng tập key (không lẫn `id` gây lỗi PGRST102)
    expect(pageCall?.payload).toHaveLength(2);
    expect(Object.keys(pageCall?.payload[0]).sort()).toEqual(Object.keys(pageCall?.payload[1]).sort());
    expect(pageCall?.payload[0].id).toBeUndefined();
    expect(pageCall?.payload[1].content).toBe('Nội dung 2');

    // Kiểm tra OfflineQueue.flush sắp xếp thứ tự FK bất chấp thứ tự enqueue
    const mem = createMemoryIdb();
    vi.spyOn(indexedDbLib, 'getIDB').mockResolvedValue(mem.db as any);
    await OfflineQueue.enqueue({
      table: 'document_pages',
      action: 'upsert',
      spaceId: sampleSpace.id,
      onConflict: 'document_id,page_number',
      payload: [{ document_id: sampleItem.id, page_number: 1, title: 'T1', content: 'A' }],
    });
    await OfflineQueue.enqueue({
      table: 'desk_documents',
      action: 'upsert',
      spaceId: sampleSpace.id,
      payload: { id: sampleItem.id, space_id: sampleSpace.id, title: 'Book' },
    });
    await OfflineQueue.enqueue({
      table: 'study_spaces',
      action: 'upsert',
      spaceId: sampleSpace.id,
      payload: { id: sampleSpace.id, owner_id: 'u1', name: 'Test', subject: 'Toán' },
    });

    const flushOrder: string[] = [];
    vi.spyOn(supabaseLib, 'getSupabase').mockReturnValue({
      from: (table: string) => ({
        upsert: vi.fn(async () => {
          flushOrder.push(table);
          return { error: null };
        }),
      }),
    } as any);

    const res = await OfflineQueue.flush();
    expect(res).toEqual({ done: 3, failed: 0 });
    expect(flushOrder).toEqual(['study_spaces', 'desk_documents', 'document_pages']);
  });
});
