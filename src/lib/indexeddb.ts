import { openDB, IDBPDatabase } from 'idb';

const DB_NAME = 'greenlearn_offline_db';
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase> | null = null;

export async function getIDB(): Promise<IDBPDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return null;

  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('keyval')) {
          db.createObjectStore('keyval');
        }
        if (!db.objectStoreNames.contains('offline_ops')) {
          db.createObjectStore('offline_ops', { keyPath: 'id', autoIncrement: true });
        }
        if (!db.objectStoreNames.contains('page_images')) {
          db.createObjectStore('page_images');
        }
      },
    });
  }

  return dbPromise;
}

/** Lưu bản đồ ảnh trang sách (`data:image/...`) cho 1 vật thể vào IndexedDB để tránh tràn localStorage (5MB). */
export async function saveItemPageImagesToIDB(
  itemId: string,
  imagesByPageNumber: Record<number, string>
): Promise<void> {
  try {
    const db = await getIDB();
    if (!db || !itemId || !db.objectStoreNames.contains('page_images')) return;
    if (Object.keys(imagesByPageNumber).length === 0) return;
    await db.put('page_images', imagesByPageNumber, itemId);
  } catch (err) {
    console.warn('Lỗi lưu ảnh trang sách vào IndexedDB:', err);
  }
}

export async function loadItemPageImagesFromIDB(
  itemId: string
): Promise<Record<number, string> | undefined> {
  try {
    const db = await getIDB();
    if (!db || !itemId || !db.objectStoreNames.contains('page_images')) return undefined;
    return await db.get('page_images', itemId);
  } catch {
    return undefined;
  }
}

export async function deleteItemPageImagesFromIDB(itemId: string): Promise<void> {
  try {
    const db = await getIDB();
    if (!db || !itemId || !db.objectStoreNames.contains('page_images')) return;
    await db.delete('page_images', itemId);
  } catch {
    // ignore
  }
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await getIDB();
  if (!db) return undefined;
  return db.get('keyval', key);
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await getIDB();
  if (!db) return;
  await db.put('keyval', value, key);
}

export async function idbDelete(key: string): Promise<void> {
  const db = await getIDB();
  if (!db) return;
  await db.delete('keyval', key);
}
