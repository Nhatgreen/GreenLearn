import { DeskItem, DrawingStroke, IntelineThread, StudySpace } from '@/types/studyspace';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Sinh UUID v4 hợp lệ trên cả trình duyệt hiện đại, Node và môi trường test.
 */
export function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Chuyển đổi nhất quán (deterministic) một ID cũ bất kỳ (như `sticky-17...`, `space-ai-math`)
 * sang UUID v4 hợp lệ để không làm gãy kiểu `UUID` trên PostgreSQL và vẫn giữ ổn định giữa các lần lưu.
 */
export function toDeterministicUuid(input: string): string {
  if (isValidUuid(input)) return input;
  const normalized = input || 'empty';
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  let h3 = 0x12345678;
  let h4 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31 + i), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ ((ch << 5) - ch + i), 0x27d4eb2f) >>> 0;
  }
  const hex =
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0');

  const timeHi = ((parseInt(hex.slice(12, 16), 16) & 0x0fff) | 0x4000)
    .toString(16)
    .padStart(4, '0');
  const clockSeq = ((parseInt(hex.slice(16, 20), 16) & 0x3fff) | 0x8000)
    .toString(16)
    .padStart(4, '0');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${timeHi}-${clockSeq}-${hex.slice(20, 32)}`;
}

export function ensureUuid(value?: string | null): string {
  if (typeof value === 'string' && isValidUuid(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    return toDeterministicUuid(value.trim());
  }
  return createUuid();
}

/**
 * Chuẩn hóa toàn bộ ID bàn học, vật thể, trang và dây nối Inteline cũ sang UUID hợp lệ,
 * đồng thời giữ nguyên toàn vẹn tham chiếu khóa ngoại (`sourceItemId`, `targetStickyId`, `mindMapParentId`).
 */
export function migrateLegacySpacesToUuid(spaces: StudySpace[]): {
  spaces: StudySpace[];
  idMap: Map<string, string>;
  changed: boolean;
} {
  const idMap = new Map<string, string>();
  let changed = false;

  const mapId = (rawId: string, scopePrefix = ''): string => {
    if (isValidUuid(rawId)) return rawId;
    const mapped = toDeterministicUuid(scopePrefix ? `${scopePrefix}:${rawId}` : rawId);
    idMap.set(rawId, mapped);
    changed = true;
    return mapped;
  };

  const nextSpaces = spaces.map((space) => {
    // Bàn học nhóm tạm giữ nguyên roomId để không lệch kênh Realtime của phòng
    const nextSpaceId = space.isEphemeralRoom ? space.id : mapId(space.id, 'space');

    const nextItems: DeskItem[] = (space.items || []).map((item) => {
      const nextItemId = mapId(item.id, `item:${nextSpaceId}`);
      const nextParentId = item.mindMapParentId
        ? mapId(item.mindMapParentId, `item:${nextSpaceId}`)
        : undefined;
      const nextSourceDocs = item.sourceDocuments?.map((doc) => ({
        ...doc,
        id: mapId(doc.id, `item:${nextSpaceId}`),
      }));
      const nextPages = (item.pages || []).map((p, idx) => ({
        ...p,
        id: isValidUuid(p.id)
          ? p.id
          : toDeterministicUuid(`page:${nextItemId}:${p.pageNumber ?? idx + 1}:${p.id || idx}`),
      }));
      const pagesChanged = nextPages.some((p, i) => p.id !== item.pages?.[i]?.id);
      if (pagesChanged) changed = true;

      if (
        nextItemId === item.id &&
        nextParentId === item.mindMapParentId &&
        !pagesChanged &&
        !item.sourceDocuments
      ) {
        return item;
      }

      return {
        ...item,
        id: nextItemId,
        mindMapParentId: nextParentId,
        sourceDocuments: nextSourceDocs ?? item.sourceDocuments,
        pages: nextPages,
      };
    });

    const nextThreads: IntelineThread[] | undefined = space.threads?.map((thread) => {
      const nextThreadId = mapId(thread.id, `thread:${nextSpaceId}`);
      const nextSourceItemId = mapId(thread.sourceItemId, `item:${nextSpaceId}`);
      const nextTargetStickyId = mapId(thread.targetStickyId, `item:${nextSpaceId}`);
      if (
        nextThreadId === thread.id &&
        nextSourceItemId === thread.sourceItemId &&
        nextTargetStickyId === thread.targetStickyId
      ) {
        return thread;
      }
      return {
        ...thread,
        id: nextThreadId,
        sourceItemId: nextSourceItemId,
        targetStickyId: nextTargetStickyId,
      };
    });

    return {
      ...space,
      id: nextSpaceId,
      items: nextItems,
      threads: nextThreads,
    };
  });

  return { spaces: changed ? nextSpaces : spaces, idMap, changed };
}

export function migrateLegacyStrokesToUuid(
  strokes: DrawingStroke[],
  itemIdMap: Map<string, string>,
  spaceIdForScope = ''
): { strokes: DrawingStroke[]; changed: boolean } {
  let changed = false;
  const nextStrokes = strokes.map((stroke, idx) => {
    const nextId = isValidUuid(stroke.id)
      ? stroke.id
      : toDeterministicUuid(`stroke:${spaceIdForScope}:${stroke.id || idx}`);
    if (nextId !== stroke.id) changed = true;

    let nextAttached = stroke.attachedToItemId;
    if (nextAttached && !isValidUuid(nextAttached)) {
      nextAttached =
        itemIdMap.get(nextAttached) ||
        toDeterministicUuid(`item:${spaceIdForScope}:${nextAttached}`);
      changed = true;
    }

    if (nextId === stroke.id && nextAttached === stroke.attachedToItemId) {
      return stroke;
    }
    return {
      ...stroke,
      id: nextId,
      attachedToItemId: nextAttached,
    };
  });

  return { strokes: changed ? nextStrokes : strokes, changed };
}
