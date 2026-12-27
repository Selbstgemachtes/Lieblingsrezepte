const $ = (id) => document.getElementById(id);

if (document.body.classList.contains("start")) startPage();
else if (document.body.classList.contains("einkaufsliste")) shoppingPage();
else recipePage();

// The shopping list lives in this browser only: recipes with their portions, and what is ticked off.
function loadList() {
  try {
    const list = JSON.parse(localStorage.getItem("einkaufsliste"));
    if (list?.rezepte && list.erledigt) return list;
  } catch { /* storage blocked or unreadable */ }
  return { rezepte: {}, erledigt: {} };
}

function saveList(list) {
  try {
    localStorage.setItem("einkaufsliste", JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

// Also after going back and after changes in another tab.
function onListChange(update) {
  window.addEventListener("pageshow", update);
  window.addEventListener("storage", update);
}

function startPage() {
  const input = $("suche");
  const sorting = $("sortieren");
  const cards = [...document.querySelectorAll(".karte")];
  const tabs = [...document.querySelectorAll(".reiter button")];
  const params = new URLSearchParams(location.search);
  let category = params.get("k") || "";
  if (!tabs.some((tab) => tab.dataset.kategorie === category)) category = "";
  input.value = params.get("q") || "";
  sorting.value = params.get("s") || "";
  if (sorting.selectedIndex < 0) sorting.value = "";

  // The cards arrive in alphabetical order. Equal ones are sorted by time, then by name.
  function sort() {
    const key = sorting.value;
    const sorted = key ? [...cards].sort((a, b) => a.dataset[key] - b.dataset[key] || a.dataset.zeit - b.dataset.zeit) : cards;
    document.querySelector(".karten").append(...sorted);
    for (const count of document.querySelectorAll(".zutatenzahl")) count.hidden = key !== "zutaten";
  }

  function update() {
    const terms = input.value.normalize("NFC").toLowerCase().replaceAll("ß", "ss").split(/\s+/).filter(Boolean);
    let count = 0;
    for (const card of cards) {
      const hit = (!category || card.dataset.kategorie === category)
        && terms.every((term) => card.dataset.suche.includes(term));
      card.hidden = !hit;
      count += hit;
    }
    for (const tab of tabs) tab.setAttribute("aria-pressed", tab.dataset.kategorie === category);
    $("anzahl").textContent = count === 1 ? "1 Rezept" : `${count} Rezepte`;
    $("leer").hidden = count > 0;

    // Keep the filter in the address so that going back restores it.
    const query = new URLSearchParams();
    if (input.value.trim()) query.set("q", input.value.trim());
    if (category) query.set("k", category);
    if (sorting.value) query.set("s", sorting.value);
    history.replaceState(null, "", query.size ? `?${query}` : location.pathname);
  }

  input.addEventListener("input", update);
  sorting.addEventListener("change", () => { sort(); update(); });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") input.blur(); });
  for (const tab of tabs) tab.addEventListener("click", () => {
    category = tab.dataset.kategorie;
    tab.scrollIntoView({ block: "nearest", inline: "center" });
    update();
  });
  if (category) tabs.find((tab) => tab.dataset.kategorie === category).scrollIntoView({ block: "nearest", inline: "center" });
  $("zuruecksetzen").addEventListener("click", () => { input.value = ""; category = ""; update(); });
  sort();
  update();

  onListChange(() => {
    const count = Object.keys(loadList().rezepte).length;
    const button = $("zur-liste").firstElementChild;
    button.classList.toggle("leise", !count);
    button.textContent = count ? `Einkaufsliste (${count === 1 ? "1 Rezept" : `${count} Rezepte`})` : "Einkaufsliste";
  });
}

function formatAmount(value) {
  if (value >= 20) return Math.round(value).toLocaleString("de-DE");
  const whole = Math.floor(value + 0.01);
  const fraction = [[0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"]]
    .find(([size]) => Math.abs(value - whole - size) < 0.01);
  if (fraction) return (whole || "") + fraction[1];
  return value.toLocaleString("de-DE", { maximumFractionDigits: value < 1 ? 2 : 1 });
}

function recipePage() {
  // Return to the filtered list instead of opening a fresh one.
  $("zurueck").addEventListener("click", (event) => {
    const list = new URL($("zurueck").href).pathname.replace(/index\.html$/, "");
    if (!document.referrer) return;
    const from = new URL(document.referrer);
    if (from.origin === location.origin && from.pathname.replace(/index\.html$/, "") === list) {
      event.preventDefault();
      history.back();
    }
  });

  const { basis, rezept } = document.querySelector(".menge").dataset;
  const base = Number(basis);
  let portions = base;
  function scale(next) {
    portions = Math.max(next, Math.min(1, base / 2));
    const factor = portions / base;
    $("portionen").textContent = formatAmount(portions);
    for (const amount of document.querySelectorAll("[data-menge]")) {
      amount.textContent = formatAmount(amount.dataset.menge * factor);
    }
    for (const button of document.querySelectorAll("[data-faktor]")) {
      button.setAttribute("aria-pressed", Number(button.dataset.faktor) === factor);
    }
    document.querySelector('[data-schritt="-1"]').disabled = portions <= 1;
    showListButton();
  }
  function showListButton() {
    const { rezepte } = loadList();
    const listed = rezepte[rezept];
    const count = Object.keys(rezepte).length;
    const same = listed === portions;
    $("einkaufen").textContent = same ? "✓ Auf der Einkaufsliste"
      : listed ? "Menge auf der Einkaufsliste ändern" : "Auf die Einkaufsliste";
    $("einkaufen").setAttribute("aria-pressed", same);
    $("zur-liste").textContent = count ? `Einkaufsliste (${count})` : "Einkaufsliste";
  }
  $("einkaufen").addEventListener("click", () => {
    const list = loadList();
    if (list.rezepte[rezept] === portions) delete list.rezepte[rezept];
    else list.rezepte[rezept] = portions;
    if (saveList(list)) showListButton();
    else $("einkaufen").textContent = "Geht in diesem Browser nicht";
  });
  onListChange(showListButton);
  for (const button of document.querySelectorAll("[data-faktor]")) {
    button.addEventListener("click", () => scale(base * button.dataset.faktor));
  }
  for (const button of document.querySelectorAll("[data-schritt]")) {
    button.addEventListener("click", () => {
      const step = Number(button.dataset.schritt);
      scale(step > 0 ? Math.floor(portions) + 1 : Math.ceil(portions) - 1);
    });
  }
  // Cook the amount that was bought.
  scale(loadList().rezepte[rezept] || base);
  const screenOn = keepScreenOn();
  cookingMode(screenOn);
}

// The button and cooking mode can each ask for the screen to stay on;
// it may switch off again only when neither does.
function keepScreenOn() {
  const button = $("anlassen");
  const label = button.textContent;
  const wanted = new Set();
  let lock = null;
  let pending = false;

  function show() {
    button.setAttribute("aria-pressed", Boolean(lock) && wanted.has("knopf"));
    $("wach").hidden = !lock;
  }

  async function update() {
    if (pending) return;
    if (!wanted.size) {
      const old = lock;
      lock = null;
      show();
      await old?.release();
      return;
    }
    if (lock || !navigator.wakeLock || document.visibilityState !== "visible") return show();
    pending = true;
    try {
      const next = await navigator.wakeLock.request("screen");
      lock = next;
      // The browser releases the lock whenever the page is hidden.
      next.addEventListener("release", () => { if (lock === next) { lock = null; show(); } });
    } catch {
      // Refused, for example in battery saver.
      if (wanted.delete("knopf")) {
        button.textContent = "Geht gerade nicht";
        setTimeout(() => { button.textContent = label; }, 3000);
      }
    }
    pending = false;
    if (lock && !wanted.size) return update();
    show();
  }

  function set(who, on) {
    if (on) wanted.add(who);
    else wanted.delete(who);
    update();
  }

  button.hidden = !navigator.wakeLock;
  button.addEventListener("click", () => set("knopf", !wanted.has("knopf")));
  document.addEventListener("visibilitychange", update);
  return { set };
}

function cookingMode(screenOn) {
  const dialog = $("kochmodus");
  const steps = [...document.querySelectorAll(".schritte li p")];
  const ingredients = $("zutaten");
  const home = ingredients.parentElement;
  let current = 0;
  let showList = false;

  function show() {
    // The real list moves into the dialog, so ticks and amounts stay in sync.
    if (showList) $("schritt").replaceChildren(ingredients);
    else {
      home.append(ingredients);
      const text = steps[current].cloneNode(true);
      text.className = "gross";
      $("schritt").replaceChildren(text);
    }
    $("schritt").scrollTop = 0;
    $("stand").textContent = showList ? "Zutaten" : `Schritt ${current + 1} von ${steps.length}`;
    $("vor").disabled = showList || current === 0;
    $("liste").textContent = showList ? "Zum Schritt" : "Zutaten";
    $("weiter").disabled = showList;
    $("weiter").textContent = current === steps.length - 1 ? "Fertig" : "Weiter";
  }

  function close() {
    home.append(ingredients);
    if (dialog.open) dialog.close();
    screenOn.set("kochmodus", false);
  }

  $("kochen").addEventListener("click", () => {
    showList = false;
    dialog.showModal();
    // A history entry lets the phone's back gesture leave cooking mode only.
    history.pushState({ kochmodus: true }, "");
    show();
    $("schritt").focus();
    screenOn.set("kochmodus", true);
  });
  $("schliessen").addEventListener("click", () => history.back());
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); history.back(); });
  dialog.addEventListener("close", close);
  window.addEventListener("popstate", close);
  $("vor").addEventListener("click", () => { current -= 1; show(); });
  $("liste").addEventListener("click", () => { showList = !showList; show(); });
  $("weiter").addEventListener("click", () => {
    if (current === steps.length - 1) { current = 0; history.back(); return; }
    current += 1;
    show();
  });
}

// Add up the ingredients of all recipes on the list.
function addUp(list, { einheiten, rezepte }) {
  const items = new Map();
  for (const [slug, portions] of Object.entries(list.rezepte)) {
    const recipe = rezepte[slug];
    for (const part of recipe.zutaten) {
      if (!items.has(part.name)) items.set(part.name, { ...part, mengen: new Map(), hinweise: new Set(), wunsch: true });
      const item = items.get(part.name);
      if (part.menge !== null) {
        const amount = part.menge * portions / recipe.portionen;
        item.mengen.set(part.einheit, (item.mengen.get(part.einheit) || 0) + amount);
      } else item.ohneMenge = true;
      if (part.hinweis) item.hinweise.add(part.hinweis);
      item.wunsch &&= part.wunsch;
    }
  }

  function amountText(amount, unit) {
    if (unit === "g" || unit === "ml") {
      if (amount < 1000) return `${formatAmount(amount)} ${unit}`;
      const large = (amount / 1000).toLocaleString("de-DE", { maximumFractionDigits: 2 });
      return `${large} ${unit === "g" ? "kg" : "l"}`;
    }
    if (["EL", "TL"].includes(unit)) return `${formatAmount(amount)} ${unit}`;
    // Nobody sells half an onion or a quarter of a bunch.
    const whole = Math.ceil(amount - 0.01);
    return unit ? `${whole} ${whole === 1 ? unit : einheiten[unit]}` : String(whole);
  }

  return [...items.values()].map((item) => {
    if (item.mengen.has("ml")) {
      for (const [spoon, size] of [["EL", 15], ["TL", 5]]) {
        item.mengen.set("ml", item.mengen.get("ml") + (item.mengen.get(spoon) || 0) * size);
        item.mengen.delete(spoon);
      }
    }
    if (item.mengen.size > 1) item.mengen.delete("Prise");
    // Spoonfuls and pinches usually come from the cupboard.
    const stock = [...item.mengen.keys()].every((unit) => ["EL", "TL", "Prise"].includes(unit));
    if (stock && item.ohneMenge) item.mengen.clear();
    if (item.mengen.size > 1 && item.mengen.has("")) {
      item.mengen.set("Stück", (item.mengen.get("Stück") || 0) + item.mengen.get(""));
      item.mengen.delete("");
    }
    const units = [...item.mengen.keys()];
    const single = units.length === 1 && units[0] === "" && item.mengen.get("") <= 1.01;
    const hints = [...item.hinweise];
    if (item.wunsch) hints.unshift("nach Wunsch");
    if (!stock && item.ohneMenge) hints.push("etwas mehr einplanen");
    return {
      schluessel: item.name,
      menge: units.map((unit) => amountText(item.mengen.get(unit), unit)).join(" + "),
      name: !units.length ? item.text : single ? item.name : item.mehrzahl,
      hinweis: hints.join(", "),
      vorrat: stock,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "de"));
}

function shoppingPage() {
  const data = JSON.parse($("daten").textContent);
  let list, items, before;
  // A tick counts only for the amount it was set for.
  const done = (item) => list.erledigt[item.schluessel] === item.menge;

  function element(tag, properties, ...children) {
    const node = Object.assign(document.createElement(tag), properties);
    node.append(...children);
    return node;
  }

  function itemRow(item) {
    const box = element("input", { type: "checkbox", checked: done(item) });
    box.addEventListener("change", () => {
      if (box.checked) list.erledigt[item.schluessel] = item.menge;
      else delete list.erledigt[item.schluessel];
      saveList(list);
    });
    const text = element("span", {}, element("b", { textContent: item.menge }), ` ${item.name}`);
    if (item.hinweis) text.append(element("small", { textContent: item.hinweis }));
    return element("li", {}, element("label", {}, box, text));
  }

  function recipeRow(slug) {
    const recipe = data.rezepte[slug];
    const portions = list.rezepte[slug];
    const step = recipe.portionen >= 20 ? recipe.portionen / 2 : 1;
    const set = (next) => { list.rezepte[slug] = next; saveList(list); show(); };
    const less = element("button", { type: "button", textContent: "−", disabled: portions <= step });
    const more = element("button", { type: "button", textContent: "+" });
    const remove = element("button", { type: "button", className: "entfernen", textContent: "Entfernen" });
    less.setAttribute("aria-label", `Weniger ${recipe.titel}`);
    more.setAttribute("aria-label", `Mehr ${recipe.titel}`);
    remove.setAttribute("aria-label", `${recipe.titel} entfernen`);
    less.addEventListener("click", () => set((Math.ceil(portions / step) - 1) * step));
    more.addEventListener("click", () => set((Math.floor(portions / step) + 1) * step));
    remove.addEventListener("click", () => change(`${recipe.titel} entfernt.`, () => { delete list.rezepte[slug]; }));
    return element("li", {},
      element("div", { className: "zeile" }, element("a", { href: `rezepte/${slug}.html`, textContent: recipe.titel }), remove),
      element("div", { className: "zaehler" }, less,
        element("output", {}, element("b", { textContent: formatAmount(portions) }), ` ${recipe.einheit}`), more));
  }

  function show() {
    items = addUp(list, data);
    const slugs = Object.keys(list.rezepte);
    const buy = items.filter((item) => !item.vorrat);
    const stock = items.filter((item) => item.vorrat);
    $("kaufen").replaceChildren(...buy.map(itemRow));
    $("vorrat").replaceChildren(...stock.map(itemRow));
    $("rezepte").replaceChildren(...slugs.map(recipeRow));
    $("vorrat-teil").hidden = !stock.length;
    $("inhalt").hidden = $("teilen-leiste").hidden = !slugs.length;
    $("leer").hidden = slugs.length > 0;
  }

  function load() {
    list = loadList();
    // Recipes can disappear from the site.
    for (const slug of Object.keys(list.rezepte)) if (!data.rezepte[slug]) delete list.rezepte[slug];
    show();
  }

  function change(message, action) {
    before = structuredClone(list);
    action();
    saveList(list);
    show();
    $("meldung").firstElementChild.textContent = message;
    $("meldung").hidden = false;
    clearTimeout(change.timer);
    change.timer = setTimeout(() => { $("meldung").hidden = true; }, 8000);
  }

  $("rueckgaengig").addEventListener("click", () => {
    list = before;
    saveList(list);
    $("meldung").hidden = true;
    show();
  });
  $("leeren").addEventListener("click", () => change("Liste geleert.", () => { list = { rezepte: {}, erledigt: {} }; }));

  const label = navigator.share ? "Liste teilen" : "Liste kopieren";
  $("teilen").textContent = label;
  $("teilen").addEventListener("click", async () => {
    const lines = (stock) => items.filter((item) => item.vorrat === stock && !done(item))
      .map((item) => `- ${item.menge} ${item.name}`.replace("  ", " ") + (item.hinweis ? ` (${item.hinweis})` : ""));
    const stock = lines(true);
    const text = ["Einkaufsliste", ...lines(false), ...(stock.length ? ["", "Vorrat prüfen", ...stock] : [])].join("\n");
    let result = "Kopiert";
    try {
      if (navigator.share) return await navigator.share({ text });
      await navigator.clipboard.writeText(text);
    } catch (error) {
      if (error.name === "AbortError") return;
      try { await navigator.clipboard.writeText(text); } catch { result = "Geht gerade nicht"; }
    }
    $("teilen").textContent = result;
    setTimeout(() => { $("teilen").textContent = label; }, 3000);
  });

  load();
  onListChange(load);
}
