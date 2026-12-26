import { demoRecipe, makeDraft, type DraftStore } from "./draft";
import { newId, type LibraryCollection, type LibraryDocument, type LibraryRepository, type LibrarySnapshot } from "./model";

export interface LibraryViewOptions {
  repository: LibraryRepository;
  drafts: DraftStore;
  onOpen(document: LibraryDocument): void;
  onCapture(mode: "camera" | "files"): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
};

export async function mountLibrary(host: HTMLElement, options: LibraryViewOptions): Promise<void> {
  let snapshot = await options.repository.load();
  const activeCollection = { id: "all" };
  const render = (): void => {
    host.replaceChildren();
    const page = el("main", "library");
    page.setAttribute("aria-labelledby", "library-heading");
    const top = el("header", "library__header");
    const intro = el("div");
    const title = el("h1"); title.id = "library-heading"; title.textContent = "Your library";
    const sub = el("p", "library__lede"); sub.textContent = "Keep recipes, letters and notes together on this device.";
    intro.append(title, sub);
    top.append(intro);
    const privacy = el("p", "privacy-note");
    privacy.textContent = "Offline and private · Photos and text stay on this device. No account or cloud upload.";
    page.append(top, privacy);

    const actions = el("section", "library__actions");
    actions.setAttribute("aria-label", "Start reading");
    const camera = el("button", "button button--primary"); camera.type = "button"; camera.textContent = "Take a photo";
    camera.addEventListener("click", () => options.onCapture("camera"));
    const files = el("button", "button"); files.type = "button"; files.textContent = "Choose an image";
    files.addEventListener("click", () => options.onCapture("files"));
    const sample = el("button", "button"); sample.type = "button"; sample.textContent = "Try the sample recipe";
    sample.addEventListener("click", () => { const draft = demoRecipe(); options.drafts.write(draft); options.onOpen(draft); });
    actions.append(camera, files, sample);
    const savedDraft = options.drafts.read();
    if (savedDraft) {
      const resume = el("button", "button button--resume"); resume.type = "button";
      resume.textContent = `Continue draft · ${savedDraft.title} (${savedDraft.pages.length} pages)`;
      resume.addEventListener("click", () => options.onOpen(savedDraft));
      actions.append(resume);
    }
    page.append(actions);

    const collectionBar = el("section", "collection-bar");
    collectionBar.setAttribute("aria-label", "Collections");
    const collectionHeading = el("h2"); collectionHeading.textContent = "Collections";
    const chips = el("div", "collection-bar__chips");
    const all = collectionChip("All documents", "all", activeCollection.id, (id) => { activeCollection.id = id; render(); });
    chips.append(all);
    snapshot.collections.forEach((collection) => chips.append(collectionChip(collection.name, collection.id, activeCollection.id, (id) => { activeCollection.id = id; render(); })));
    const addCollection = el("form", "collection-create");
    const collectionName = el("input"); collectionName.type = "text"; collectionName.maxLength = 60; collectionName.required = true;
    collectionName.placeholder = "New collection"; collectionName.setAttribute("aria-label", "New collection name");
    const createCollection = el("button", "button button--small"); createCollection.type = "submit"; createCollection.textContent = "Add";
    addCollection.append(collectionName, createCollection);
    addCollection.addEventListener("submit", async (event) => {
      event.preventDefault(); const name = collectionName.value.trim(); if (!name) return;
      const collection: LibraryCollection = { id: newId("collection"), name, createdAt: new Date().toISOString() };
      snapshot = { ...snapshot, collections: [...snapshot.collections, collection] };
      await options.repository.save(snapshot); activeCollection.id = collection.id; render();
    });
    collectionBar.append(collectionHeading, chips, addCollection);
    if (activeCollection.id !== "all") {
      const selected = snapshot.collections.find((item) => item.id === activeCollection.id);
      if (selected) {
        const rename = el("form", "collection-rename");
        const input = el("input"); input.value = selected.name; input.maxLength = 60; input.setAttribute("aria-label", "Rename collection");
        const saveName = el("button", "button button--small"); saveName.type = "submit"; saveName.textContent = "Rename";
        const remove = el("button", "button button--small button--quiet"); remove.type = "button"; remove.textContent = "Delete collection";
        rename.append(input, saveName, remove);
        rename.addEventListener("submit", async (event) => {
          event.preventDefault(); const value = input.value.trim(); if (!value) return;
          snapshot = { ...snapshot, collections: snapshot.collections.map((item) => item.id === selected.id ? { ...item, name: value } : item) };
          await options.repository.save(snapshot); render();
        });
        remove.addEventListener("click", async () => {
          snapshot = { ...snapshot, collections: snapshot.collections.filter((item) => item.id !== selected.id), documents: snapshot.documents.map((doc) => doc.collectionId === selected.id ? { ...doc, collectionId: null } : doc) };
          activeCollection.id = "all"; await options.repository.save(snapshot); render();
        });
        collectionBar.append(rename);
      }
    }
    page.append(collectionBar);

    const docsSection = el("section", "library__documents");
    const docsHeading = el("h2"); docsHeading.textContent = "Saved documents";
    const documents = snapshot.documents.filter((doc) => activeCollection.id === "all" || doc.collectionId === activeCollection.id);
    docsSection.append(docsHeading);
    if (!documents.length) {
      const empty = el("p", "empty-state"); empty.textContent = "Nothing saved here yet. Start with a photo, an image file or the sample recipe."; docsSection.append(empty);
    }
    const list = el("ul", "document-list");
    documents.forEach((documentRecord) => {
      const card = el("li", "document-card");
      const info = el("div", "document-card__info");
      const open = el("button", "document-card__open"); open.type = "button"; open.textContent = documentRecord.title;
      open.addEventListener("click", () => options.onOpen(documentRecord));
      const meta = el("p", "document-card__meta"); meta.textContent = `${documentRecord.pages.length} ${documentRecord.pages.length === 1 ? "page" : "pages"} · Saved ${new Date(documentRecord.updatedAt).toLocaleDateString()}`;
      info.append(open, meta);
      const controls = el("div", "document-card__controls");
      const edit = el("details", "rename-control");
      const summary = el("summary"); summary.textContent = "Rename";
      const form = el("form");
      const input = el("input"); input.type = "text"; input.required = true; input.maxLength = 100; input.value = documentRecord.title; input.setAttribute("aria-label", `New title for ${documentRecord.title}`);
      const save = el("button", "button button--small"); save.type = "submit"; save.textContent = "Save title";
      form.append(input, save); edit.append(summary, form);
      form.addEventListener("submit", async (event) => {
        event.preventDefault(); const value = input.value.trim(); if (!value) return;
        snapshot = { ...snapshot, documents: snapshot.documents.map((doc) => doc.id === documentRecord.id ? { ...doc, title: value, updatedAt: new Date().toISOString() } : doc) };
        await options.repository.save(snapshot); render();
      });
      const collection = el("select"); collection.setAttribute("aria-label", `Collection for ${documentRecord.title}`);
      const none = el("option"); none.value = ""; none.textContent = "No collection"; collection.append(none);
      snapshot.collections.forEach((item) => { const opt = el("option"); opt.value = item.id; opt.textContent = item.name; collection.append(opt); });
      collection.value = documentRecord.collectionId ?? "";
      collection.addEventListener("change", async () => {
        snapshot = { ...snapshot, documents: snapshot.documents.map((doc) => doc.id === documentRecord.id ? { ...doc, collectionId: collection.value || null } : doc) };
        await options.repository.save(snapshot); render();
      });
      controls.append(edit, collection);
      card.append(info, controls); list.append(card);
    });
    docsSection.append(list); page.append(docsSection);

    const limits = el("details", "reading-limits");
    const summary = el("summary"); summary.textContent = "About handwriting reading";
    const copy = el("p"); copy.textContent = "Reading runs on this device with no external AI service. Neat print and clear handwriting work best. Heavy cursive, faded ink and overlapping strokes may need correction; uncertain words are flagged, and [Unreadable] marks a gap.";
    limits.append(summary, copy); page.append(limits);
    host.append(page);
  };
  render();
}

function collectionChip(name: string, id: string, activeId: string, select: (id: string) => void): HTMLButtonElement {
  const chip = document.createElement("button"); chip.type = "button"; chip.className = "collection-chip";
  chip.textContent = name; chip.setAttribute("aria-pressed", String(id === activeId));
  chip.addEventListener("click", () => select(id));
  return chip;
}

export function startBlankDraft(): LibraryDocument { return makeDraft(); }
