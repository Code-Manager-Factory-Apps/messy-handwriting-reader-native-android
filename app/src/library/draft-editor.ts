import { createPageTray } from "./page-tray";
import { movePage, removePage, type LibraryDocument, type LibraryPage, type LibraryRepository } from "./model";
import { saveDraft, type DraftStore } from "./draft";
import { createResizablePanes } from "../shell/navigation";

export interface DraftEditorOptions {
  repository: LibraryRepository;
  drafts: DraftStore;
  onAddPage(): Promise<LibraryPage | null>;
  onSaved(document: LibraryDocument): void;
  onCancel(): void;
}

export function mountDraftEditor(host: HTMLElement, initial: LibraryDocument, options: DraftEditorOptions): void {
  let draft = structuredClone(initial);
  const shell = document.createElement("main"); shell.className = "draft-editor";
  shell.setAttribute("aria-labelledby", "draft-title-heading");
  const header = document.createElement("header"); header.className = "draft-editor__header";
  const heading = document.createElement("h1"); heading.id = "draft-title-heading"; heading.textContent = "Review and save";
  const back = document.createElement("button"); back.type = "button"; back.className = "button button--quiet"; back.textContent = "Back to library";
  back.addEventListener("click", options.onCancel);
  header.append(back, heading);
  const form = document.createElement("form"); form.className = "draft-editor__form";
  const titleLabel = document.createElement("label"); titleLabel.htmlFor = "draft-document-title"; titleLabel.textContent = "Document title";
  const title = document.createElement("input"); title.id = "draft-document-title"; title.type = "text"; title.maxLength = 100; title.required = true; title.value = draft.title;
  const workspace = document.createElement("div"); workspace.className = "draft-editor__workspace";
  const pageContent = document.createElement("section"); pageContent.className = "draft-editor__content"; pageContent.setAttribute("aria-label", "Page transcripts");
  const imagePreview = document.createElement("section"); imagePreview.className = "draft-editor__image"; imagePreview.setAttribute("aria-label", "Page image preview");
  const trayHost = document.createElement("aside"); trayHost.className = "draft-editor__tray";
  const actions = document.createElement("footer"); actions.className = "draft-editor__actions";
  const add = document.createElement("button"); add.type = "button"; add.className = "button"; add.textContent = "Add page";
  const save = document.createElement("button"); save.type = "submit"; save.className = "button button--primary"; save.textContent = "Save document";
  const status = document.createElement("p"); status.className = "draft-editor__status"; status.setAttribute("role", "status");

  const persistDraft = (): void => {
    draft = { ...draft, title: title.value.trim() || "Untitled document", updatedAt: new Date().toISOString() };
    try { options.drafts.write(draft); }
    catch { status.textContent = "Draft recovery could not be updated. Check this device’s available storage."; }
  };
  const render = (): void => {
    pageContent.replaceChildren();
    imagePreview.replaceChildren();
    const firstPage = draft.pages[0];
    if (firstPage?.source) {
      const image = document.createElement("img"); image.src = firstPage.source; image.alt = `Preview of page 1, ${draft.title}`;
      imagePreview.append(image);
    } else {
      const previewHint = document.createElement("p"); previewHint.className = "empty-state";
      previewHint.textContent = firstPage ? "The page image is stored locally. Transcript is shown beside it." : "Page image preview appears here.";
      imagePreview.append(previewHint);
    }
    if (!draft.pages.length) {
      const empty = document.createElement("p"); empty.className = "empty-state"; empty.textContent = "Add a page to begin your document."; pageContent.append(empty);
    }
    draft.pages.forEach((page, index) => {
      const article = document.createElement("article"); article.className = "draft-page";
      const pageHeading = document.createElement("h2"); pageHeading.textContent = `Page ${index + 1}`;
      const transcript = document.createElement("p"); transcript.className = "draft-page__transcript"; transcript.textContent = page.transcript || "No transcript yet. You can add or edit text in review.";
      article.append(pageHeading, transcript); pageContent.append(article);
    });
    trayHost.replaceChildren(createPageTray(draft.pages, {
      move: (from, to) => { draft = { ...draft, pages: movePage(draft.pages, from, to) }; persistDraft(); render(); },
      remove: (id) => { draft = { ...draft, pages: removePage(draft.pages, id) }; persistDraft(); render(); },
    }));
  };
  title.addEventListener("input", () => { persistDraft(); });
  add.addEventListener("click", async () => {
    add.disabled = true; status.textContent = "Adding page…";
    try {
      const page = await options.onAddPage();
      if (page) { draft = { ...draft, pages: [...draft.pages, page] }; persistDraft(); render(); }
      status.textContent = page ? `Page ${draft.pages.length} added.` : "No page was added.";
    } catch { status.textContent = "Could not add that page. Your draft is still saved."; }
    finally { add.disabled = false; }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!title.value.trim()) { title.focus(); return; }
    save.disabled = true; status.textContent = "Saving…";
    try {
      draft = { ...draft, title: title.value.trim() };
      const saved = await saveDraft(draft, options.repository, options.drafts);
      status.textContent = "Saved to your library."; options.onSaved(saved);
    } catch {
      status.textContent = "Could not save. Your draft remains available on this device.";
      try { options.drafts.write(draft); } catch { status.textContent = "Could not save this document or its recovery draft. Check this device’s available storage."; }
    } finally { save.disabled = false; }
  });
  form.append(titleLabel, title, workspace, actions, status);
  workspace.append(createResizablePanes(imagePreview, pageContent), trayHost);
  actions.append(add, save);
  shell.append(header, form);
  host.replaceChildren(shell);
  render();
  if (!initial.pages.length) persistDraft();
}
