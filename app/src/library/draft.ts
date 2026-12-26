import { newId, type LibraryDocument, type LibraryPage, type LibraryRepository } from "./model";

const DRAFT_KEY = "messy-reader.draft.v1";

function browserStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined {
  try { return typeof window !== "undefined" ? window.localStorage : undefined; }
  catch { return undefined; }
}

export interface DraftStore {
  read(): LibraryDocument | null;
  write(draft: LibraryDocument): void;
  clear(): void;
}

export class LocalDraftStore implements DraftStore {
  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined =
    browserStorage()) {}
  read(): LibraryDocument | null {
    try {
      const raw = this.storage?.getItem(DRAFT_KEY);
      if (!raw) return null;
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object") return null;
      const draft = value as Partial<LibraryDocument>;
      return typeof draft.id === "string" && typeof draft.title === "string" && Array.isArray(draft.pages)
        ? draft as LibraryDocument : null;
    } catch { return null; }
  }
  write(draft: LibraryDocument): void { this.storage?.setItem(DRAFT_KEY, JSON.stringify(draft)); }
  clear(): void { this.storage?.removeItem(DRAFT_KEY); }
}

export function makeDraft(title = "Untitled document", pages: LibraryPage[] = []): LibraryDocument {
  const now = new Date().toISOString();
  return { id: newId("doc"), title, collectionId: null, pages: [...pages], createdAt: now, updatedAt: now };
}

export async function saveDraft(draft: LibraryDocument, repository: LibraryRepository, drafts: DraftStore): Promise<LibraryDocument> {
  const now = new Date().toISOString();
  const saved = { ...draft, title: draft.title.trim() || "Untitled document", updatedAt: now };
  const snapshot = await repository.load();
  const existingIndex = snapshot.documents.findIndex((document) => document.id === saved.id);
  if (existingIndex < 0) snapshot.documents.unshift(saved);
  else snapshot.documents[existingIndex] = saved;
  await repository.save(snapshot);
  drafts.clear();
  return saved;
}

export function demoRecipe(): LibraryDocument {
  const now = new Date().toISOString();
  return {
    id: newId("demo"), title: "Auntie’s Ginger Tea", collectionId: null, createdAt: now, updatedAt: now,
    pages: [
      { id: newId("page"), transcript: "Auntie’s Ginger Tea\n\n2 cups water\n1 thumb of fresh ginger, sliced\n2 teaspoons honey", addedAt: now },
      { id: newId("page"), transcript: "Bring the water and ginger to a gentle boil.\n\nTurn off the heat and steep for 5 minutes. Stir in honey. Serve warm with lemon if you like.", addedAt: now },
    ],
  };
}
