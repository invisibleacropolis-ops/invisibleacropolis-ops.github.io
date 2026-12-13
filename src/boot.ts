/**
 * Entry switch for /kami.html. The default experience is Kakuriyo (the hidden
 * world of the kami). The previous neon-wireframe dimension is preserved
 * in full and reachable with ?classic while it awaits its final resting
 * place in the archive.
 */
const params = new URLSearchParams(window.location.search);

// Every model must be loaded before the world builds. There is no substitute
// world: any failure stops the boot and is shown on the page, not hidden.
const showBootFailure = (error: unknown) => {
  console.error(error);
  const panel = document.createElement("pre");
  panel.setAttribute("role", "alert");
  panel.textContent = `Kakuriyo failed to start.

${error instanceof Error ? error.message : String(error)}`;
  panel.style.cssText = "position:fixed;inset:auto 24px 24px 24px;z-index:9999;margin:0;padding:16px 20px;"
    + "background:#1b0f12;color:#ffd7d7;border:1px solid #c04a4a;border-radius:8px;"
    + "font:13px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;";
  document.body.append(panel);
};

const withKamiModels = (start: () => Promise<unknown>) =>
  import("./yokai/kamiModels.ts")
    .then(({ preloadKamiModels }) => preloadKamiModels(import.meta.env.BASE_URL))
    .then(start)
    .catch(showBootFailure);

if (params.has("kami")) {
  void withKamiModels(() => import("./yokai/kamiStudio.ts"));
} else if (params.has("classic")) {
  void import("./index.ts");
} else {
  void withKamiModels(() => import("./yokai/main.ts"));
}
