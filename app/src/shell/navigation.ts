export type AppRoute = "library" | "capture" | "review";

export interface NavigationOptions {
  initialRoute?: AppRoute;
  onNavigate(route: AppRoute): void;
}

export function createNavigation(options: NavigationOptions): HTMLElement {
  const nav = document.createElement("nav");
  nav.className = "app-nav";
  nav.setAttribute("aria-label", "Main navigation");
  const routes: Array<{ route: AppRoute; label: string }> = [
    { route: "library", label: "Library" }, { route: "capture", label: "Capture" }, { route: "review", label: "Review" },
  ];
  routes.forEach(({ route, label }) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "app-nav__item"; button.textContent = label;
    button.dataset.route = route; button.setAttribute("aria-current", route === (options.initialRoute ?? "library") ? "page" : "false");
    button.addEventListener("click", () => {
      nav.querySelectorAll<HTMLButtonElement>("[data-route]").forEach((item) => item.setAttribute("aria-current", "false"));
      button.setAttribute("aria-current", "page"); options.onNavigate(route);
    });
    nav.append(button);
  });
  return nav;
}

/** Two keyboard-adjustable panes for wide review windows. */
export function createResizablePanes(imagePane: HTMLElement, textPane: HTMLElement): HTMLElement {
  const split = document.createElement("div"); split.className = "workspace-split";
  const left = document.createElement("section"); left.className = "workspace-split__pane workspace-split__pane--image"; left.append(imagePane);
  const right = document.createElement("section"); right.className = "workspace-split__pane workspace-split__pane--text"; right.append(textPane);
  const grip = document.createElement("div"); grip.className = "workspace-split__grip"; grip.tabIndex = 0;
  grip.setAttribute("role", "separator"); grip.setAttribute("aria-label", "Resize image and transcript panes");
  grip.setAttribute("aria-orientation", "vertical"); grip.setAttribute("aria-valuemin", "25"); grip.setAttribute("aria-valuemax", "75"); grip.setAttribute("aria-valuenow", "50");
  let ratio = 50;
  const apply = (): void => { left.style.flexBasis = `${ratio}%`; right.style.flexBasis = `${100 - ratio}%`; grip.setAttribute("aria-valuenow", String(ratio)); };
  grip.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault(); ratio = Math.max(25, Math.min(75, ratio + (event.key === "ArrowRight" ? 5 : -5))); apply();
  });
  grip.addEventListener("pointerdown", (event) => {
    const rect = split.getBoundingClientRect();
    const move = (moveEvent: PointerEvent): void => { ratio = Math.max(25, Math.min(75, ((moveEvent.clientX - rect.left) / rect.width) * 100)); apply(); };
    const up = (): void => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up, { once: true });
  });
  split.append(left, grip, right); return split;
}
