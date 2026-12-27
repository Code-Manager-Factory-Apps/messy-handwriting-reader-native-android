import { createRuntime } from "./runtime/composition";

/** Keep startup resilient across standalone web routes and native entry points. */
const root = document.querySelector<HTMLElement>("#app");
if (root) {
  void createRuntime().then((runtime) => {
    root.dataset.platform = runtime.platform;
    root.setAttribute("aria-label", "Messy Handwriting Reader");
    root.replaceChildren();
  }).catch(() => {
    root.textContent = "Private storage is unavailable in this browser session.";
  });
}
