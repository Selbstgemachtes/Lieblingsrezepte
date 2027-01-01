// Light or dark: as the device is set, unless someone switched on the start page.
// Runs before the page is drawn, so that it doesn't flash in the wrong colours.
const modus = (() => {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;

  function chosen() {
    try { return localStorage.getItem("modus"); } catch { return null; }
  }

  function show(mode = chosen()) {
    const dark = mode ? mode === "dunkel" : system.matches;
    root.dataset.modus = dark ? "dunkel" : "hell";
    document.querySelector('meta[name="theme-color"]').content = dark ? "#141614" : "#fffdf5";
    const button = document.getElementById("modus");
    if (button) button.title = button.ariaLabel = dark ? "Helle Ansicht" : "Dunkle Ansicht";
  }

  function change() {
    const next = root.dataset.modus === "dunkel" ? "hell" : "dunkel";
    try {
      // Back at the device's own setting, follow it again.
      if (next === (system.matches ? "dunkel" : "hell")) localStorage.removeItem("modus");
      else localStorage.setItem("modus", next);
    } catch { /* storage blocked: only for this page */ }
    show(next);
  }

  system.addEventListener("change", () => show());
  window.addEventListener("storage", () => show());
  window.addEventListener("pageshow", () => show());
  show();
  return { change, show };
})();
