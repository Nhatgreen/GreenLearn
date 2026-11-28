import { describe, it, expect } from 'vitest';
import {
  buildRoomPageImagePath,
  getVisibleAndPrefetchPageNumbers,
  mergePageUrlsIntoPages,
  mergeIncomingPageChunks,
} from './RoomBookImageService';

describe('RoomBookImageService pure helpers', () => {
  it('builds sanitized room image paths under host user folder', () => {
    const path = buildRoomPageImagePath('user-1', 'room/abc', 'book:99', 5, 'webp');
    expect(path).toBe('user-1/rooms/room_abc/book_99/page-5.webp');
  });

  it('computes visible N, N+1 and prefetch pages skipping already loaded images', () => {
    const pages = [
      { id: 'p1', pageNumber: 1, title: 'T1', text: 'A', image: 'https://signed/1' },
      { id: 'p2', pageNumber: 2, title: 'T2', text: 'B' },
      { id: 'p3', pageNumber: 3, title: 'T3', text: 'C' },
      { id: 'p4', pageNumber: 4, title: 'T4', text: 'D' },
    ];
    // currentPageIndex = 0 -> leftIdx = 0 -> pageNumbers [1,2,3,4], trang 1 đã có ảnh nên bỏ qua
    expect(
      getVisibleAndPrefetchPageNumbers(
        { currentPageIndex: 0, pageCount: 10, pages },
        2
      )
    ).toEqual([2, 3, 4]);

    // currentPageIndex = 3 -> leftIdx = 2 -> pageNumbers [3,4,5,6]
    expect(
      getVisibleAndPrefetchPageNumbers(
        { currentPageIndex: 3, pageCount: 10, pages },
        2
      )
    ).toEqual([3, 4, 5, 6]);
  });

  it('merges signed URLs into pages without losing text and preserves image on text chunks', () => {
    const initial = [
      { id: 'p1', pageNumber: 1, title: 'Trang 1', text: 'Nội dung toán' },
    ];
    const withUrls = mergePageUrlsIntoPages(initial, {
      1: 'https://signed/1',
      2: 'https://signed/2',
    });
    expect(withUrls).toHaveLength(2);
    expect(withUrls[0].text).toBe('Nội dung toán');
    expect(withUrls[0].image).toBe('https://signed/1');
    expect(withUrls[1].image).toBe('https://signed/2');

    // Khi gói text SYNC_ITEM_PAGES (isFirstChunk=true) đến sau mà không có image, vẫn giữ image đã nhận
    const afterChunk = mergeIncomingPageChunks(
      withUrls,
      [
        { id: 'p1', pageNumber: 1, title: 'Trang 1', text: 'Nội dung toán mới' },
        { id: 'p2', pageNumber: 2, title: 'Trang 2', text: 'Chương 1' },
      ],
      true
    );
    expect(afterChunk[0].text).toBe('Nội dung toán mới');
    expect(afterChunk[0].image).toBe('https://signed/1');
    expect(afterChunk[1].text).toBe('Chương 1');
    expect(afterChunk[1].image).toBe('https://signed/2');
  });
});
