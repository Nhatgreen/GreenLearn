'use client';

import { useEffect, useRef } from 'react';
import { getSupabase } from '@/lib/supabase';
import { DeskItem } from '@/types/studyspace';
import { Database } from '@/types/database.types';
import { deskItemToRow, rowToDeskItem } from '@/services/StudySpaceService';

type DeskDocumentRow = Database['public']['Tables']['desk_documents']['Row'];

export function getDeskItemFingerprint(item: DeskItem, spaceId: string): string {
  const row = deskItemToRow(item, spaceId);
  const pageCount = item.pages?.length ?? 0;
  const pagesSig = (item.pages || [])
    .map((p) => `${p.pageNumber}:${p.title || ''}:${p.text || ''}`)
    .join('|');
  return JSON.stringify({ row, pageCount, pagesSig });
}

export function computeChangedDeskItems(
  items: DeskItem[],
  snapshotBySpace: Map<string, Map<string, string>>,
  spaceId: string
): DeskItem[] {
  const prevMap = snapshotBySpace.get(spaceId);
  if (!prevMap) {
    return items;
  }
  return items.filter((item) => {
    const nextFp = getDeskItemFingerprint(item, spaceId);
    return prevMap.get(item.id) !== nextFp;
  });
}

export function markDeskItemsSaved(
  items: DeskItem[],
  snapshotBySpace: Map<string, Map<string, string>>,
  spaceId: string
): void {
  const map = new Map<string, string>();
  for (const item of items) {
    map.set(item.id, getDeskItemFingerprint(item, spaceId));
  }
  snapshotBySpace.set(spaceId, map);
}

export function getDeskPagesFingerprint(item: DeskItem): string {
  if (!item.pages || item.pages.length === 0) return '';
  return item.pages
    .map((p) => `${p.pageNumber}:${p.title || ''}:${p.text || ''}`)
    .join('|');
}

export function computeUnchangedPageItemIds(
  items: DeskItem[],
  pageSnapshotBySpace: Map<string, Map<string, string>>,
  spaceId: string
): Set<string> {
  const unchanged = new Set<string>();
  const prevMap = pageSnapshotBySpace.get(spaceId);
  if (!prevMap) return unchanged;
  for (const item of items) {
    if (!item.pages || item.pages.length === 0) continue;
    if (prevMap.get(item.id) === getDeskPagesFingerprint(item)) {
      unchanged.add(item.id);
    }
  }
  return unchanged;
}

export function markDeskPagesSaved(
  items: DeskItem[],
  pageSnapshotBySpace: Map<string, Map<string, string>>,
  spaceId: string
): void {
  const map = new Map<string, string>();
  for (const item of items) {
    if (item.pages && item.pages.length > 0) {
      map.set(item.id, getDeskPagesFingerprint(item));
    }
  }
  pageSnapshotBySpace.set(spaceId, map);
}

export function isDeskItemEquivalent(a: DeskItem, b: DeskItem): boolean {
  if (a.updatedAt && b.updatedAt && a.updatedAt === b.updatedAt) {
    return true;
  }
  return (
    a.title === b.title &&
    a.x === b.x &&
    a.y === b.y &&
    a.rotation === b.rotation &&
    a.scale === b.scale &&
    a.zIndex === b.zIndex &&
    (a.stickyText || '') === (b.stickyText || '') &&
    (a.stickyColor || '') === (b.stickyColor || '') &&
    (a.width || 0) === (b.width || 0) &&
    (a.height || 0) === (b.height || 0)
  );
}

interface UseDeskRealtimeSyncOptions {
  enabled: boolean;
  spaceId: string;
  selectedItemIdRef: React.MutableRefObject<string | null>;
  getExistingItem: (itemId: string) => DeskItem | undefined;
  onRemoteUpsert: (item: DeskItem) => void;
  onRemoteDelete: (itemId: string) => void;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function useDeskRealtimeSync({
  enabled,
  spaceId,
  selectedItemIdRef,
  getExistingItem,
  onRemoteUpsert,
  onRemoteDelete,
}: UseDeskRealtimeSyncOptions): void {
  const callbacksRef = useRef({
    getExistingItem,
    onRemoteUpsert,
    onRemoteDelete,
  });
  callbacksRef.current = { getExistingItem, onRemoteUpsert, onRemoteDelete };

  useEffect(() => {
    if (!enabled || !spaceId || !UUID_REGEX.test(spaceId)) return;
    const supabase = getSupabase();
    if (!supabase) return;

    const channel = supabase
      .channel(`desk-docs-${spaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'desk_documents',
          filter: `space_id=eq.${spaceId}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const row = payload.new as DeskDocumentRow | null;
            if (!row || !row.id) return;

            // Bỏ qua vật thể đang được người dùng chọn/kéo/sửa trực tiếp
            if (selectedItemIdRef.current === row.id) return;

            const existing = callbacksRef.current.getExistingItem(row.id);
            const mapped = rowToDeskItem(row, existing?.pages || []);

            // Bỏ qua echo của chính web (cùng updatedAt hoặc nội dung/vị trí giống hệt)
            if (existing && isDeskItemEquivalent(existing, mapped)) {
              return;
            }

            callbacksRef.current.onRemoteUpsert(mapped);
          } else if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as { id?: string } | null;
            if (oldRow?.id) {
              callbacksRef.current.onRemoteDelete(String(oldRow.id));
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [enabled, spaceId, selectedItemIdRef]);
}
