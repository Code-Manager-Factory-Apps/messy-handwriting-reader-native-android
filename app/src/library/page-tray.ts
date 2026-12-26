import type { LibraryPage } from "./model";

export interface PageTrayActions {
  move(from: number, to: number): void;
  remove(pageId: string): void;
}

export function createPageTray(pages: readonly LibraryPage[], actions: PageTrayActions): HTMLElement {
  const section = document.createElement("section");
  section.className = "page-tray";
  section.setAttribute("aria-labelledby", "page-tray-title");
  const heading = document.createElement("h2");
  heading.id = "page-tray-title";
  heading.textContent = `Pages · ${pages.length}`;
  section.append(heading);
  const list = document.createElement("ol");
  list.className = "page-tray__list";
  pages.forEach((page, index) => {
    const item = document.createElement("li");
    item.className = "page-tray__item";
    const label = document.createElement("span");
    label.className = "page-tray__label";
    label.textContent = `Page ${index + 1}`;
    item.append(label);
    const controls = document.createElement("div");
    controls.className = "page-tray__controls";
    const up = document.createElement("button");
    up.type = "button"; up.textContent = "Move up"; up.disabled = index === 0;
    up.setAttribute("aria-label", `Move page ${index + 1} earlier`);
    up.addEventListener("click", () => actions.move(index, index - 1));
    const down = document.createElement("button");
    down.type = "button"; down.textContent = "Move down"; down.disabled = index === pages.length - 1;
    down.setAttribute("aria-label", `Move page ${index + 1} later`);
    down.addEventListener("click", () => actions.move(index, index + 1));
    const remove = document.createElement("button");
    remove.type = "button"; remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove page ${index + 1}`);
    remove.addEventListener("click", () => actions.remove(page.id));
    controls.append(up, down, remove);
    item.append(controls);
    list.append(item);
  });
  section.append(list);
  return section;
}
