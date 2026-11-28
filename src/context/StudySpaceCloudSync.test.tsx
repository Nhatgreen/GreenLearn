import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { StudySpaceProvider, useStudySpace } from './StudySpaceContext';
import { StudySpaceService } from '@/services/StudySpaceService';
import { OfflineQueue } from '@/services/OfflineQueue';

const mockUser = { id: 'user-cloud-1', email: 'cloud@greenlearn.vn' };

vi.mock('@/lib/supabase', () => ({
  getSupabaseConfig: () => ({ isConfigured: false, url: '', anonKey: '' }),
  getSupabase: () => null,
}));

vi.mock('./AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    profile: { id: mockUser.id, email: mockUser.email, display_name: 'Cloud User', avatar_url: null },
    status: 'authenticated',
    isLoading: false,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('StudySpaceContext Cloud Sync Error & Recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('sets sticky error saveStatus and enqueues offline ops when Cloud save fails, then recovers on retry', async () => {
    const sampleSpace = {
      id: '00000000-0000-0000-0000-000000000501',
      name: 'Bàn học Cloud',
      subject: 'Toán',
      description: '',
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
      items: [],
      threads: [],
    };

    vi.spyOn(StudySpaceService, 'loadSpaces').mockResolvedValue([sampleSpace]);
    const saveSpaceSpy = vi
      .spyOn(StudySpaceService, 'saveSpace')
      .mockRejectedValueOnce(new Error('Cloud unavailable'))
      .mockResolvedValueOnce(undefined);
    vi.spyOn(StudySpaceService, 'upsertItems').mockResolvedValue(undefined);
    vi.spyOn(StudySpaceService, 'saveThreads').mockResolvedValue(undefined);
    vi.spyOn(StudySpaceService, 'saveStrokes').mockResolvedValue(undefined);
    const enqueueSpy = vi.spyOn(StudySpaceService, 'enqueueOfflineSync').mockResolvedValue(undefined);
    const clearQueueSpy = vi.spyOn(OfflineQueue, 'clearForSpace').mockResolvedValue(undefined);
    vi.spyOn(OfflineQueue, 'initAutoFlush').mockImplementation(() => () => {});

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StudySpaceProvider>{children}</StudySpaceProvider>
    );

    const { result } = renderHook(() => useStudySpace(), { wrapper });

    await waitFor(() => {
      expect(result.current.activeSpaceId).toBe(sampleSpace.id);
    });

    let firstSaveResult = true;
    await act(async () => {
      firstSaveResult = await result.current.saveCurrentSpaceImmediately();
    });

    expect(firstSaveResult).toBe(false);
    expect(result.current.saveStatus).toBe('error');
    expect(enqueueSpy).toHaveBeenCalledTimes(1);

    let retryResult = false;
    await act(async () => {
      retryResult = await result.current.saveCurrentSpaceImmediately();
    });

    expect(retryResult).toBe(true);
    expect(saveSpaceSpy).toHaveBeenCalledTimes(2);
    expect(clearQueueSpy).toHaveBeenCalledWith(sampleSpace.id);
    expect(result.current.saveStatus).toBe('saved');
  });

  it('migrates legacy non-UUID local spaces, saves space before items, and handles PDF upload with data images', async () => {
    const legacyLocalSpace = {
      id: 'space-legacy-toan',
      name: 'Môn toán',
      subject: 'Toán',
      description: '',
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
      items: [
        {
          id: 'sticky-1700000123',
          type: 'sticky_note',
          title: 'Ghi chú',
          x: 100,
          y: 120,
          rotation: 0,
          scale: 1,
          zIndex: 10,
          pageCount: 1,
          currentPageIndex: 0,
          stickyText: 'BÀI 14: PHÉP CHIẾU',
          pages: [],
        },
      ],
      threads: [],
    };
    localStorage.setItem('greenlearn_spaces', JSON.stringify([legacyLocalSpace]));
    localStorage.setItem('greenlearn_active_space_id', 'space-legacy-toan');

    const callOrder: string[] = [];
    vi.spyOn(StudySpaceService, 'loadSpaces').mockResolvedValue([]);
    vi.spyOn(StudySpaceService, 'saveSpace').mockImplementation(async (sp) => {
      callOrder.push(`saveSpace:${sp.id}`);
    });
    vi.spyOn(StudySpaceService, 'upsertItems').mockImplementation(async (spId, items) => {
      callOrder.push(`upsertItems:${spId}:${items.length}`);
    });
    vi.spyOn(StudySpaceService, 'saveThreads').mockResolvedValue(undefined);
    vi.spyOn(StudySpaceService, 'saveStrokes').mockResolvedValue(undefined);
    vi.spyOn(OfflineQueue, 'clearForSpace').mockResolvedValue(undefined);
    vi.spyOn(OfflineQueue, 'initAutoFlush').mockImplementation(() => () => {});

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StudySpaceProvider>{children}</StudySpaceProvider>
    );

    const { result } = renderHook(() => useStudySpace(), { wrapper });
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    await waitFor(() => {
      expect(result.current.activeSpaceId).toMatch(uuidRegex);
    });

    // Thêm sách PDF có ảnh base64
    act(() => {
      result.current.addUploadedDocument('SGK Toán 11 Tập 1', [
        { title: 'Trang 1', text: 'Chương 1', image: 'data:image/jpeg;base64,abc123' },
        { title: 'Trang 2', text: 'Chương 2', image: 'data:image/jpeg;base64,def456' },
      ]);
    });

    callOrder.length = 0;
    let saved = false;
    await act(async () => {
      saved = await result.current.saveCurrentSpaceImmediately();
    });

    expect(saved).toBe(true);
    expect(result.current.saveStatus).toBe('saved');
    // saveSpace luôn hoàn thành trước upsertItems để không vi phạm FK
    expect(callOrder[0]).toMatch(/^saveSpace:/);
    expect(callOrder[1]).toMatch(/^upsertItems:/);

    // Kiểm tra mọi item đều mang UUID hợp lệ và localStorage không lưu base64 nặng
    for (const item of result.current.activeSpace.items) {
      expect(item.id).toMatch(uuidRegex);
    }
    const storedRaw = localStorage.getItem('greenlearn_spaces') || '';
    expect(storedRaw).not.toContain('data:image/jpeg;base64');
  });
});
