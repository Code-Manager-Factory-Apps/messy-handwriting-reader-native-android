export type PageId = string;
export type CollectionId = string;

export interface LibraryPage {
  id: PageId;
  /** Local URI or data URL supplied by the capture/storage slice. */
  source?: string;
  transcript: string;
  addedAt: string;
}

export interface LibraryDocument {
  id: string;
  title: string;
  collectionId: CollectionId | null;
  pages: LibraryPage[];
  createdAt: string;
  updatedAt: string;
}

export interface LibraryCollection {
  id: CollectionId;
  name: string;
  createdAt: string;
}

export interface LibrarySnapshot {
  schemaVersion: 1;
  documents: LibraryDocument[];
  collections: LibraryCollection[];
}

export interface LibraryRepository {
  load(): Promise<LibrarySnapshot>;
  save(snapshot: LibrarySnapshot): Promise<void>;
}

export const emptySnapshot = (): LibrarySnapshot => ({ schemaVersion: 1, documents: [], collections: [] });

export function newId(prefix: string): string {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`;
}

export function orderedPages(pages: readonly LibraryPage[]): LibraryPage[] {
  return [...pages];
}

export function movePage(pages: readonly LibraryPage[], from: number, to: number): LibraryPage[] {
  if (from < 0 || from >= pages.length || to < 0 || to >= pages.length || from === to) return [...pages];
  const result = [...pages];
  const [page] = result.splice(from, 1);
  result.splice(to, 0, page);
  return result;
}

export function removePage(pages: readonly LibraryPage[], pageId: PageId): LibraryPage[] {
  return pages.filter((page) => page.id !== pageId);
}
