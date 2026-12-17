import type { PlaybookDoc } from './types';

const DB_NAME = 'ai-chart-studio-playbooks-v1';
const STORE_NAME = 'docs';
const DB_VERSION = 1;

// Safe in-memory fallback used during SSR or non-browser tests
const memoryStore = new Map<string, PlaybookDoc>();

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function listPlaybookDocs(): Promise<PlaybookDoc[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryStore.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  try {
    const db = await openDb();
    return await new Promise<PlaybookDoc[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const docs = ((req.result as PlaybookDoc[]) ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(docs);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return Array.from(memoryStore.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

export async function savePlaybookDoc(doc: PlaybookDoc): Promise<void> {
  memoryStore.set(doc.id, doc);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(doc);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
    });
  } catch {
    /* keep in memory fallback */
  }
}

export async function removePlaybookDoc(id: string): Promise<void> {
  memoryStore.delete(id);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
    });
  } catch {
    /* ignore */
  }
}
