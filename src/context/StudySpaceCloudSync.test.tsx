import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { StudySpaceProvider, useStudySpace } from './StudySpaceContext';
import { StudySpaceService } from '@/services/StudySpaceService';
import { OfflineQueue } from '@/services/OfflineQueue';

const mockUser = { id: 'user-cloud-1', email: 'cloud@greenlearn.vn' };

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
});
