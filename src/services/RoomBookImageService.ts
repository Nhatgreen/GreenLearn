import { getSupabase } from '@/lib/supabase';
import { DeskItem, PageContent } from '@/types/studyspace';

const STORAGE_BUCKET = 'documents';
const SIGNED_URL_TTL_SECONDS = 3600; // 1 giờ
const SIGNED_URL_REFRESH_MS = 50 * 60 * 1000; // làm mới trước khi hết hạn (50 phút)
const TEMP_PATHS_STORAGE_KEY = 'greenlearn_room_temp_paths';

function sanitizePathSegment(seg: string): string {
  return seg.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function buildRoomPageImagePath(
  userId: string,
  roomId: string,
  itemId: string,
  pageNumber: number,
  ext: 'webp' | 'jpg' = 'webp'
): string {
  return `${sanitizePathSegment(userId)}/rooms/${sanitizePathSegment(roomId)}/${sanitizePathSegment(itemId)}/page-${pageNumber}.${ext}`;
}

/**
 * Tính danh sách số trang (1-based) cần hiển thị và tải trước quanh `currentPageIndex`.
 * Bỏ qua các trang đã có sẵn `image`.
 */
export function getVisibleAndPrefetchPageNumbers(
  item: Pick<DeskItem, 'currentPageIndex' | 'pageCount' | 'pages'>,
  prefetchNext = 2
): number[] {
  const total = Math.max(item.pageCount || 0, item.pages?.length || 0);
  if (total <= 0) return [];

  const curIdx = Math.max(0, Math.min(item.currentPageIndex || 0, total - 1));
  const leftIdx = curIdx % 2 === 0 ? curIdx : Math.max(0, curIdx - 1);
  const candidates: number[] = [];

  for (let offset = 1; offset <= 2 + Math.max(0, prefetchNext); offset++) {
    const pNum = leftIdx + offset;
    if (pNum >= 1 && pNum <= total && !candidates.includes(pNum)) {
      candidates.push(pNum);
    }
  }

  const existingByNum = new Map<number, PageContent>();
  for (const p of item.pages || []) {
    existingByNum.set(p.pageNumber, p);
  }

  return candidates.filter((pNum) => !existingByNum.get(pNum)?.image);
}

/**
 * Gộp bản đồ `{ [pageNumber]: signedUrl }` vào danh sách trang hiện có,
 * giữ nguyên `text`/`title`/`notes` đang có.
 */
export function mergePageUrlsIntoPages(
  existingPages: PageContent[],
  urls: Record<number | string, string>
): PageContent[] {
  const byNum = new Map<number, PageContent>();
  for (const p of existingPages || []) {
    byNum.set(p.pageNumber, p);
  }

  for (const [rawKey, url] of Object.entries(urls || {})) {
    const pageNumber = Number(rawKey);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || typeof url !== 'string' || !url) {
      continue;
    }
    const existing = byNum.get(pageNumber);
    if (existing) {
      byNum.set(pageNumber, { ...existing, image: url });
    } else {
      byNum.set(pageNumber, {
        id: `remote-page-${pageNumber}`,
        pageNumber,
        title: `Trang ${pageNumber}`,
        text: '',
        image: url,
      });
    }
  }

  return Array.from(byNum.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}

/**
 * Gộp gói chunk trang chữ `SYNC_ITEM_PAGES`, luôn giữ lại `image` (Signed URL) đã có
 * nếu gói chữ đến sau không mang `image`.
 */
export function mergeIncomingPageChunks(
  existingPages: PageContent[] = [],
  chunkPages: PageContent[] = [],
  isFirstChunk?: boolean
): PageContent[] {
  const existingByNum = new Map<number, PageContent>();
  for (const p of existingPages) {
    existingByNum.set(p.pageNumber, p);
  }

  const resultByNum = new Map<number, PageContent>();
  if (!isFirstChunk) {
    for (const p of existingPages) {
      resultByNum.set(p.pageNumber, p);
    }
  } else {
    // Dù là chunk đầu, vẫn giữ lại image đã nhận từ PAGE_URLS cho các trang chưa nằm trong chunk đầu
    for (const p of existingPages) {
      if (p.image) {
        resultByNum.set(p.pageNumber, p);
      }
    }
  }

  for (const incoming of chunkPages) {
    const prev = existingByNum.get(incoming.pageNumber);
    resultByNum.set(incoming.pageNumber, {
      ...incoming,
      image: incoming.image || prev?.image,
    });
  }

  return Array.from(resultByNum.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}

function dataUrlToBlobFallback(dataUrl: string): { blob: Blob; ext: 'webp' | 'jpg'; contentType: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;
  const mime = match[1];
  const base64 = match[2];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const isWebp = mime === 'image/webp';
  return {
    blob: new Blob([bytes], { type: mime }),
    ext: isWebp ? 'webp' : 'jpg',
    contentType: mime,
  };
}

async function compressDataUrlForRoom(
  dataUrl: string,
  maxWidth = 1100
): Promise<{ blob: Blob; ext: 'webp' | 'jpg'; contentType: string } | null> {
  if (!dataUrl.startsWith('data:image/')) return null;

  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrlToBlobFallback(dataUrl);
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = dataUrl;
    });

    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrlToBlobFallback(dataUrl);

    ctx.drawImage(img, 0, 0, width, height);

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.8)
    );
    if (webpBlob && webpBlob.type === 'image/webp') {
      return { blob: webpBlob, ext: 'webp', contentType: 'image/webp' };
    }

    const jpgBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.78)
    );
    if (jpgBlob) {
      return { blob: jpgBlob, ext: 'jpg', contentType: 'image/jpeg' };
    }
  } catch {
    return dataUrlToBlobFallback(dataUrl);
  }

  return dataUrlToBlobFallback(dataUrl);
}

interface CachedPageAsset {
  path: string;
  signedUrl?: string;
  expiresAt: number;
}

const assetCache = new Map<string, CachedPageAsset>();
const roomPathsCache = new Map<string, Set<string>>();

function persistRoomPathsToStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const obj: Record<string, string[]> = {};
    for (const [rId, set] of roomPathsCache.entries()) {
      if (set.size > 0) obj[rId] = Array.from(set);
    }
    localStorage.setItem(TEMP_PATHS_STORAGE_KEY, JSON.stringify(obj));
  } catch {}
}

function recordRoomPath(roomId: string, path: string): void {
  let set = roomPathsCache.get(roomId);
  if (!set) {
    set = new Set<string>();
    roomPathsCache.set(roomId, set);
  }
  set.add(path);
  persistRoomPathsToStorage();
}

export class RoomBookImageService {
  static async ensureUploadedAndSignedUrls(params: {
    userId: string;
    roomId: string;
    itemId: string;
    pages: PageContent[];
    pageNumbers: number[];
  }): Promise<Record<number, string>> {
    const { userId, roomId, itemId, pages, pageNumbers } = params;
    const supabase = getSupabase();
    if (!supabase || !userId || !roomId || !itemId || pageNumbers.length === 0) {
      return {};
    }

    const pageByNum = new Map<number, PageContent>();
    for (const p of pages) pageByNum.set(p.pageNumber, p);

    const result: Record<number, string> = {};
    const needSign: { pageNum: number; path: string }[] = [];
    const needUpload: { pageNum: number; image: string }[] = [];
    const now = Date.now();

    for (const pNum of pageNumbers) {
      const page = pageByNum.get(pNum);
      if (!page?.image) continue;

      // Nếu ảnh đã là URL công khai/signed chứ không phải base64 data URL, dùng luôn
      if (!page.image.startsWith('data:')) {
        result[pNum] = page.image;
        continue;
      }

      const key = `${roomId}:${itemId}:${pNum}`;
      const cached = assetCache.get(key);
      if (cached) {
        if (cached.signedUrl && cached.expiresAt > now) {
          result[pNum] = cached.signedUrl;
        } else {
          needSign.push({ pageNum: pNum, path: cached.path });
        }
      } else {
        needUpload.push({ pageNum: pNum, image: page.image });
      }
    }

    // Upload song song tối đa 5 trang mỗi lô
    for (let i = 0; i < needUpload.length; i += 5) {
      const batch = needUpload.slice(i, i + 5);
      await Promise.all(
        batch.map(async ({ pageNum, image }) => {
          try {
            const compressed = await compressDataUrlForRoom(image);
            if (!compressed) return;
            const path = buildRoomPageImagePath(userId, roomId, itemId, pageNum, compressed.ext);
            const { error } = await supabase.storage
              .from(STORAGE_BUCKET)
              .upload(path, compressed.blob, {
                upsert: true,
                contentType: compressed.contentType,
                cacheControl: '3600',
              });
            if (error) {
              console.warn('Lỗi upload ảnh trang phòng nhóm:', error.message);
              return;
            }
            const key = `${roomId}:${itemId}:${pageNum}`;
            assetCache.set(key, { path, expiresAt: 0 });
            recordRoomPath(roomId, path);
            needSign.push({ pageNum, path });
          } catch (err) {
            console.warn('Lỗi nén/upload ảnh trang:', err);
          }
        })
      );
    }

    if (needSign.length > 0) {
      try {
        const { data, error } = await supabase.storage
          .from(STORAGE_BUCKET)
          .createSignedUrls(
            needSign.map((x) => x.path),
            SIGNED_URL_TTL_SECONDS
          );
        if (!error && Array.isArray(data)) {
          data.forEach((entry, idx) => {
            const target = needSign[idx];
            if (entry?.signedUrl && target) {
              result[target.pageNum] = entry.signedUrl;
              const key = `${roomId}:${itemId}:${target.pageNum}`;
              assetCache.set(key, {
                path: target.path,
                signedUrl: entry.signedUrl,
                expiresAt: Date.now() + SIGNED_URL_REFRESH_MS,
              });
            }
          });
        }
      } catch (err) {
        console.warn('Lỗi tạo Signed URL cho trang sách:', err);
      }
    }

    return result;
  }

  static async cleanupRoomFiles(roomId: string): Promise<void> {
    if (!roomId) return;
    const supabase = getSupabase();
    const set = roomPathsCache.get(roomId);
    const paths = set ? Array.from(set) : [];

    for (const key of Array.from(assetCache.keys())) {
      if (key.startsWith(`${roomId}:`)) {
        assetCache.delete(key);
      }
    }
    roomPathsCache.delete(roomId);
    persistRoomPathsToStorage();

    if (!supabase || paths.length === 0) return;
    try {
      for (let i = 0; i < paths.length; i += 50) {
        await supabase.storage.from(STORAGE_BUCKET).remove(paths.slice(i, i + 50));
      }
    } catch (err) {
      console.warn('Lỗi dọn ảnh phòng học trên Storage:', err);
    }
  }

  static async cleanupItemFiles(roomId: string, itemId: string): Promise<void> {
    if (!roomId || !itemId) return;
    const supabase = getSupabase();
    const set = roomPathsCache.get(roomId);
    const itemSeg = `/${sanitizePathSegment(itemId)}/`;
    const toRemove: string[] = [];

    for (const key of Array.from(assetCache.keys())) {
      if (key.startsWith(`${roomId}:${itemId}:`)) {
        assetCache.delete(key);
      }
    }

    if (set) {
      for (const p of Array.from(set)) {
        if (p.includes(itemSeg)) {
          toRemove.push(p);
          set.delete(p);
        }
      }
      persistRoomPathsToStorage();
    }

    if (!supabase || toRemove.length === 0) return;
    try {
      await supabase.storage.from(STORAGE_BUCKET).remove(toRemove);
    } catch (err) {
      console.warn('Lỗi dọn ảnh sách bị xóa:', err);
    }
  }

  static async cleanupStaleRoomFiles(activeRoomId: string | null): Promise<void> {
    if (typeof window === 'undefined') return;
    const supabase = getSupabase();
    if (!supabase) return;

    try {
      const raw = localStorage.getItem(TEMP_PATHS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, string[]>;
      const remaining: Record<string, string[]> = {};

      for (const [rId, paths] of Object.entries(parsed || {})) {
        if (rId === activeRoomId) {
          remaining[rId] = paths;
          continue;
        }
        if (Array.isArray(paths) && paths.length > 0) {
          for (let i = 0; i < paths.length; i += 50) {
            await supabase.storage.from(STORAGE_BUCKET).remove(paths.slice(i, i + 50));
          }
        }
      }

      if (Object.keys(remaining).length === 0) {
        localStorage.removeItem(TEMP_PATHS_STORAGE_KEY);
      } else {
        localStorage.setItem(TEMP_PATHS_STORAGE_KEY, JSON.stringify(remaining));
      }
    } catch {
      // ignore
    }
  }
}
