import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  useRealtimeMultiplayer,
  mergeSyncedDeskItems,
  shouldGuestRequestSyncOnPresenceJoin,
  stripItemForRealtimeBroadcast,
  isAuthorizedSyncActionSender,
  filterSpacesForPersistence,
  isGuestEphemeralSession,
} from './useRealtimeMultiplayer';

// Mock Supabase client
const mockSend = vi.fn();
const mockTrack = vi.fn();
const mockUntrack = vi.fn();
const mockUnsubscribe = vi.fn();
const mockOn = vi.fn().mockReturnThis();
const mockSubscribe = vi.fn().mockImplementation((cb) => {
  if (cb) cb('SUBSCRIBED');
  return mockChannel;
});

const mockChannel = {
  on: mockOn,
  subscribe: mockSubscribe,
  track: mockTrack,
  untrack: mockUntrack,
  unsubscribe: mockUnsubscribe,
  send: mockSend,
  presenceState: vi.fn().mockReturnValue({})
};

vi.mock('@/lib/supabase', () => ({
  getSupabaseConfig: vi.fn().mockReturnValue({ isConfigured: true, url: 'https://test.supabase.co', anonKey: 'test-key' }),
  getSupabase: vi.fn().mockImplementation(() => ({
    channel: vi.fn().mockReturnValue(mockChannel),
    removeChannel: vi.fn()
  }))
}));

describe('useRealtimeMultiplayer', () => {
  const originalLocation = window.location;
  const originalReplaceState = window.history.replaceState;

  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as any).location;
    window.location = new URL('https://nhatgreen.github.io/GreenLearn/?view=desk') as any;
    window.history.replaceState = vi.fn((_state, _title, url) => {
      if (url && typeof url === 'string') {
        window.location = new URL(url, 'https://nhatgreen.github.io') as any;
      }
    });
  });

  afterEach(() => {
    (window as any).location = originalLocation;
    window.history.replaceState = originalReplaceState;
  });

  it('initializes in solo mode when no room query is present', () => {
    const { result } = renderHook(() => useRealtimeMultiplayer('space-test', 'User A', true));

    expect(result.current.roomId).toBeNull();
    expect(result.current.isConnected).toBe(false);
    expect(result.current.peers).toEqual([]);
  });

  it('starts hosting a room, updates URL, and establishes realtime connection', () => {
    const { result } = renderHook(() => useRealtimeMultiplayer('space-test', 'Host User', true));

    act(() => {
      const roomId = result.current.startHostingRoom('custom-room-123', 'edit');
      expect(roomId).toBe('custom-room-123');
    });

    expect(result.current.roomId).toBe('custom-room-123');
    expect(result.current.isHost).toBe(true);
    expect(result.current.roomPermission).toBe('edit');
    expect(result.current.isConnected).toBe(true);
    expect(window.location.search).toContain('room=custom-room-123');
    expect(window.location.search).toContain('perm=edit');
    expect(mockTrack).toHaveBeenCalled();
  });

  it('broadcasts desk actions via the channel', () => {
    const { result } = renderHook(() => useRealtimeMultiplayer('space-test', 'Host User', true));

    act(() => {
      result.current.startHostingRoom('room-test-broadcast', 'edit');
    });

    act(() => {
      result.current.broadcastDeskAction({
        type: 'ITEM_MOVE',
        payload: { id: 'item-1', x: 100, y: 200 }
      });
    });

    expect(mockSend).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'desk_action',
      payload: {
        type: 'ITEM_MOVE',
        payload: { id: 'item-1', x: 100, y: 200 }
      }
    });
  });

  it('broadcasts SYNC_SPACE_ITEMS and SYNC_SPACE_STROKES actions', () => {
    const { result } = renderHook(() => useRealtimeMultiplayer('space-test', 'Host User', true));

    act(() => {
      result.current.startHostingRoom('room-test-sync', 'edit');
    });

    act(() => {
      result.current.broadcastDeskAction({
        type: 'SYNC_SPACE_ITEMS',
        payload: {
          targetId: 'all',
          spaceId: 'space-test',
          spaceName: 'Bàn học kiểm thử',
          items: [{
            id: 'note-1',
            type: 'sticky_note',
            title: 'Ghi chú',
            x: 200,
            y: 300,
            zIndex: 1,
            rotation: 0,
            scale: 1,
            pageCount: 1,
            currentPageIndex: 0,
            pages: [],
            stickyText: 'Đã đồng bộ!'
          }]
        }
      });
    });

    expect(mockSend).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'desk_action',
      payload: expect.objectContaining({
        type: 'SYNC_SPACE_ITEMS'
      })
    });
  });

  it('leaves the room cleanly and removes URL room parameters', () => {
    const { result } = renderHook(() => useRealtimeMultiplayer('space-test', 'Host User', true));

    act(() => {
      result.current.startHostingRoom('room-leave-test', 'view_only');
    });
    expect(result.current.isConnected).toBe(true);

    act(() => {
      result.current.leaveRoom();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.roomId).toBeNull();
    expect(result.current.peers).toEqual([]);
    expect(window.location.search).not.toContain('room=');
  });

  it('toggles fallback simulation peers when offline', () => {
    const { result } = renderHook(() => useRealtimeMultiplayer('space-test', 'Solo User', true));

    expect(result.current.peers).toEqual([]);

    act(() => {
      result.current.toggleSimulation();
    });

    expect(result.current.peers.length).toBeGreaterThan(0);
    expect(result.current.hasPeers).toBe(true);

    act(() => {
      result.current.toggleSimulation();
    });

    expect(result.current.peers).toEqual([]);
  });

  it('merges synced desk items by id and preserves existing pages when incoming pages are empty', () => {
    const existingBook = {
      id: 'book-1',
      type: 'book' as const,
      title: 'SGK Toán 11',
      x: 100,
      y: 100,
      rotation: 0,
      scale: 1,
      zIndex: 10,
      pageCount: 2,
      currentPageIndex: 0,
      pages: [
        { id: 'p1', pageNumber: 1, title: 'Trang 1', text: 'Nội dung 1' },
        { id: 'p2', pageNumber: 2, title: 'Trang 2', text: 'Nội dung 2' },
      ],
    };

    const incomingLightweightBook = {
      ...existingBook,
      x: 240,
      pages: [],
    };

    const incomingNewNote = {
      id: 'note-2',
      type: 'sticky_note' as const,
      title: 'Ghi chú',
      x: 300,
      y: 200,
      rotation: 0,
      scale: 1,
      zIndex: 11,
      pageCount: 1,
      currentPageIndex: 0,
      pages: [],
      stickyText: 'Mới',
    };

    const merged = mergeSyncedDeskItems(
      [existingBook],
      [incomingLightweightBook, incomingNewNote]
    );

    expect(merged).toHaveLength(2);
    expect(merged[0].x).toBe(240);
    expect(merged[0].pages).toHaveLength(2);
    expect(merged[0].pages[0].text).toBe('Nội dung 1');
    expect(merged[1].id).toBe('note-2');

    // Khi Host làm rỗng trang thật (pageCount === 0), không giữ lại pages cũ
    const emptiedBook = { ...existingBook, pageCount: 0, pages: [] };
    const mergedEmptied = mergeSyncedDeskItems([existingBook], [emptiedBook]);
    expect(mergedEmptied[0].pages).toHaveLength(0);

    // Khi incoming thiếu pageCount (undefined), vẫn giữ lại pages hiện có nếu gói đến có pages rỗng
    const missingCountBook = { ...existingBook, pageCount: undefined as any, pages: [] };
    const mergedMissing = mergeSyncedDeskItems([existingBook], [missingCountBook]);
    expect(mergedMissing[0].pages).toHaveLength(2);
    expect(mergedMissing[0].pageCount).toBe(2);
  });

  it('normalizes pageCount in stripItemForRealtimeBroadcast even when pageCount is undefined', () => {
    const stripped = stripItemForRealtimeBroadcast({
      id: 'book-2',
      type: 'book',
      title: 'Sách',
      x: 0,
      y: 0,
      rotation: 0,
      scale: 1,
      zIndex: 1,
      pageCount: undefined as any,
      currentPageIndex: 0,
      pages: [
        { id: 'p1', pageNumber: 1, title: 'T1', text: 'A' },
        { id: 'p2', pageNumber: 2, title: 'T2', text: 'B' },
      ],
    });
    expect(stripped.pages).toEqual([]);
    expect(stripped.pageCount).toBe(2);
  });

  it('authorizes SYNC_* and PAGE_URLS actions only from verified host peer on guest', () => {
    const hostSet = new Set(['host-user-1']);
    const editorSet = new Set(['editor-user-1']);
    expect(isAuthorizedSyncActionSender('SYNC_SPACE_STATE', 'host-user-1', false, hostSet)).toBe(true);
    expect(isAuthorizedSyncActionSender('PAGE_URLS', 'host-user-1', false, hostSet)).toBe(true);
    expect(isAuthorizedSyncActionSender('PAGE_URLS', 'spoof-peer', false, hostSet)).toBe(false);
    expect(isAuthorizedSyncActionSender('SYNC_SPACE_ITEMS', 'spoof-peer', false, hostSet)).toBe(false);
    expect(isAuthorizedSyncActionSender('SYNC_ITEM_PAGES', undefined, false, hostSet)).toBe(false);
    expect(isAuthorizedSyncActionSender('SYNC_ITEM_PAGES', 'editor-user-1', true, hostSet, editorSet)).toBe(true);
    expect(isAuthorizedSyncActionSender('SYNC_SPACE_STATE', 'editor-user-1', true, hostSet, editorSet)).toBe(false);
    expect(isAuthorizedSyncActionSender('SYNC_SPACE_STATE', 'host-user-1', true, hostSet)).toBe(false);
    expect(isAuthorizedSyncActionSender('REQUEST_PAGE', undefined, true, hostSet)).toBe(true);
    expect(isAuthorizedSyncActionSender('ITEM_MOVE', undefined, false, hostSet)).toBe(true);
  });

  it('filters out temporary guest room spaces without dropping owned spaces', () => {
    const ownedIds = new Set(['owned-room-id', 'personal-1']);
    const filtered = filterSpacesForPersistence(
      [
        { id: 'personal-1', subject: 'Toán' },
        { id: 'owned-room-id', subject: 'Học nhóm trực tuyến' },
        { id: 'room-xyz', subject: 'Tự do' },
        { id: 'other-shared', subject: 'Học nhóm trực tuyến', isEphemeralRoom: true },
      ],
      'room-xyz',
      ownedIds
    );
    expect(filtered).toEqual([
      { id: 'personal-1', subject: 'Toán' },
      { id: 'owned-room-id', subject: 'Học nhóm trực tuyến' },
    ]);

    // Khi nạp lại từ localStorage (guestRoomId = null, ownedSpaceIds = undefined):
    // chỉ loại bỏ isEphemeralRoom === true, KHÔNG loại bàn thật kể cả group_study hay bất kỳ subject nào
    expect(
      filterSpacesForPersistence(
        [
          { id: 'personal-1', subject: 'Toán' },
          { id: 'group-study-real', subject: 'Học nhóm' },
          { id: 'custom-subject-real', subject: 'Học nhóm trực tuyến' },
          { id: 'temp-room', subject: 'Học nhóm trực tuyến', isEphemeralRoom: true },
        ],
        null
      )
    ).toEqual([
      { id: 'personal-1', subject: 'Toán' },
      { id: 'group-study-real', subject: 'Học nhóm' },
      { id: 'custom-subject-real', subject: 'Học nhóm trực tuyến' },
    ]);
  });

  it('does not treat owner opening own ?room=<id> on another device as guest session', () => {
    const ownedIds = new Set(['space-owner-1']);

    // Owner mở ?room=space-owner-1 ở thiết bị khác (isHost=false do thiếu localStorage)
    expect(
      isGuestEphemeralSession({
        roomId: 'space-owner-1',
        isHost: false,
        activeSpaceId: 'space-owner-1',
        activeSpace: { id: 'space-owner-1', isEphemeralRoom: false },
        ownedSpaceIds: ownedIds,
      })
    ).toBe(false);

    // Guest thực sự mở ?room=space-other (không thuộc ownedSpaceIds)
    expect(
      isGuestEphemeralSession({
        roomId: 'space-other',
        isHost: false,
        activeSpaceId: 'space-other',
        activeSpace: { id: 'space-other', isEphemeralRoom: true },
        ownedSpaceIds: ownedIds,
      })
    ).toBe(true);
  });

  it('requests sync again only on guest when host (isPresenter) joins later', () => {
    expect(
      shouldGuestRequestSyncOnPresenceJoin(false, [{ id: 'host-1', isPresenter: true }], 'guest-1')
    ).toBe(true);
    expect(
      shouldGuestRequestSyncOnPresenceJoin(true, [{ id: 'guest-1', isPresenter: false }], 'host-1')
    ).toBe(false);
    expect(
      shouldGuestRequestSyncOnPresenceJoin(false, [{ id: 'guest-2', isPresenter: false }], 'guest-1')
    ).toBe(false);
    expect(
      shouldGuestRequestSyncOnPresenceJoin(false, [{ id: 'guest-1', isPresenter: true }], 'guest-1')
    ).toBe(false);
  });
});
