import { describe, it, expect } from 'vitest';
import { DeskItem } from '@/types/studyspace';
import {
  computeChangedDeskItems,
  markDeskItemsSaved,
  isDeskItemEquivalent,
  computeUnchangedPageItemIds,
  markDeskPagesSaved,
} from './useDeskRealtimeSync';

const makeNote = (overrides: Partial<DeskItem> = {}): DeskItem => ({
  id: '550e8400-e29b-41d4-a716-446655440010',
  type: 'sticky_note',
  title: 'Ghi chú',
  x: 120,
  y: 120,
  rotation: 0,
  scale: 1,
  zIndex: 21,
  pageCount: 1,
  currentPageIndex: 0,
  pages: [],
  stickyText: 'Hello',
  stickyColor: '#fef08a',
  width: 220,
  height: 200,
  ...overrides,
});

describe('useDeskRealtimeSync helpers', () => {
  it('detects only changed items after markDeskItemsSaved', () => {
    const spaceId = '550e8400-e29b-41d4-a716-446655440001';
    const snapshot = new Map<string, Map<string, string>>();

    const item1 = makeNote({ id: 'item-1', stickyText: 'A' });
    const item2 = makeNote({ id: 'item-2', stickyText: 'B' });

    // Chưa có snapshot -> trả về toàn bộ
    expect(computeChangedDeskItems([item1, item2], snapshot, spaceId)).toHaveLength(2);

    markDeskItemsSaved([item1, item2], snapshot, spaceId);
    expect(computeChangedDeskItems([item1, item2], snapshot, spaceId)).toHaveLength(0);

    // Chỉ sửa item2 -> chỉ item2 nằm trong danh sách cần upsert
    const updatedItem2 = { ...item2, stickyText: 'B-edited' };
    const changed = computeChangedDeskItems([item1, updatedItem2], snapshot, spaceId);
    expect(changed).toHaveLength(1);
    expect(changed[0].id).toBe('item-2');
  });

  it('detects equivalent items to prevent realtime echo', () => {
    const a = makeNote({ updatedAt: '2026-11-28T10:00:00.000Z' });
    const bSameTs = makeNote({ updatedAt: '2026-11-28T10:00:00.000Z', x: 999 });
    expect(isDeskItemEquivalent(a, bSameTs)).toBe(true);

    const bDiffContent = makeNote({
      updatedAt: '2026-11-28T10:00:01.000Z',
      stickyText: 'Changed',
    });
    expect(isDeskItemEquivalent(a, bDiffContent)).toBe(false);

    const cNoTs = makeNote({ updatedAt: undefined });
    const dSameFields = makeNote({ updatedAt: '2026-11-28T10:00:01.000Z' });
    expect(isDeskItemEquivalent(cNoTs, dSameFields)).toBe(true);
  });

  it('skips re-upserting document_pages when only position or page index changes', () => {
    const spaceId = '550e8400-e29b-41d4-a716-446655440001';
    const pageSnapshot = new Map<string, Map<string, string>>();
    const book = makeNote({
      id: 'book-1',
      type: 'book',
      pages: [{ id: 'p1', pageNumber: 1, title: 'Ch1', text: 'Nội dung' }],
    });

    expect(computeUnchangedPageItemIds([book], pageSnapshot, spaceId).size).toBe(0);

    markDeskPagesSaved([book], pageSnapshot, spaceId);
    const movedBook = { ...book, x: 500, currentPageIndex: 1 };
    const skipped = computeUnchangedPageItemIds([movedBook], pageSnapshot, spaceId);
    expect(skipped.has('book-1')).toBe(true);

    const editedBook = {
      ...book,
      pages: [{ id: 'p1', pageNumber: 1, title: 'Ch1', text: 'Nội dung mới' }],
    };
    expect(computeUnchangedPageItemIds([editedBook], pageSnapshot, spaceId).has('book-1')).toBe(false);
  });
});
