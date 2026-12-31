const $ = (id) => document.getElementById(id);

// Saves the site on the device for use without a connection. See web/sw.js.
navigator.serviceWorker?.register(new URL("sw.js", document.currentScript.src)).catch(() => { /* works without */ });

// Tally sends people back here with "?danke" after a form was sent. Reloading the page does not thank them again.
function showThanks() {
  const url = new URL(location.href);
  const number = url.searchParams.get("danke"); // after an upload: its number in Tally
  const answered = number === "antwort"; // after a question about an upload, by way of web/antwort.html
  const thanks = (answered && $("beantwortet")) || document.querySelector(".danke");
  if (!thanks || number === null) return;
  if (answered) rememberAnswer();
  else if (/^\w{1,30}$/.test(number) && $("ergebnisse")) rememberUpload(number);
  url.searchParams.delete("danke");
  history.replaceState(history.state, "", url);
  thanks.hidden = false;
}

// Uploads sent from this browser, until their result was seen: number, time and the result that was closed last.
function loadUploads() {
  try {
    const uploads = JSON.parse(localStorage.getItem("einsendungen"));
    if (Array.isArray(uploads)) return uploads.filter(({ zeit }) => Date.now() - zeit < 30 * 24 * 60 * 60 * 1000);
  } catch { /* storage blocked or unreadable */ }
  return [];
}

function saveUploads(uploads) {
  try { localStorage.setItem("einsendungen", JSON.stringify(uploads)); } catch { /* storage blocked */ }
}

function rememberUpload(nummer) {
  const uploads = loadUploads();
  if (!uploads.some((upload) => upload.nummer === nummer)) saveUploads([...uploads, { nummer, zeit: Date.now() }]);
}

// The question is answered: its result stays away until it changes.
function rememberAnswer() {
  saveUploads(loadUploads().map(({ antwortet, ...upload }) => (antwortet ? { ...upload, gesehen: antwortet, zeit: Date.now() } : upload)));
}

// The recipes this browser has seen on the start page, or null on the first visit.
function knownRecipes() {
  try {
    const known = JSON.parse(localStorage.getItem("bekannt"));
    if (Array.isArray(known)) return known;
  } catch { /* storage blocked or unreadable */ }
  return null;
}

const recipeOf = (card) => card.querySelector("a").getAttribute("href").replace(/^rezepte\/|\.html$/g, "");

// Only ever adds: without a connection an older copy of the page may be shown, which lacks the latest recipes.
function rememberRecipes(slugs = []) {
  const here = [...document.querySelectorAll(".karte")].map(recipeOf);
  const known = new Set([...(knownRecipes() || here), ...slugs]);
  try { localStorage.setItem("bekannt", JSON.stringify([...known])); } catch { /* storage blocked: nothing is announced */ }
}

// Names the recipes added since the last visit, once. Coming back from one of them shows the others again.
function announceRecipes(cards, showNewest) {
  const longest = 5;
  const known = knownRecipes();
  const back = performance.getEntriesByType("navigation")[0]?.type === "back_forward";
  const before = (back && history.state?.neu) || [];
  const fresh = cards.filter((card) => before.includes(recipeOf(card)) || (known && !known.includes(recipeOf(card))))
    .sort((a, b) => a.dataset.neueste - b.dataset.neueste);
  rememberRecipes(cards.map(recipeOf));
  history.replaceState({ ...history.state, neu: fresh.map(recipeOf) }, "");
  const wanted = fresh.filter((card) => !onlyVegetarian() || card.dataset.vegetarisch === "true");
  if (!wanted.length) return;

  const links = wanted.slice(0, longest).map((card) => {
    const link = document.createElement("a");
    link.href = card.querySelector("a").href;
    link.textContent = card.querySelector("strong").textContent;
    return link;
  });
  const text = document.createElement("p");
  $("neu").replaceChildren(text);
  if (wanted.length === 1) text.append("Neu: ", links[0]);
  else {
    text.textContent = "Neu seit deinem letzten Besuch:";
    const list = document.createElement("ul");
    list.append(...links.map((link) => {
      const item = document.createElement("li");
      item.append(link);
      return item;
    }));
    $("neu").append(list);
  }
  if (wanted.length > longest) {
    const more = document.createElement("button");
    more.type = "button";
    more.textContent = `${wanted.length - longest} weitere zeigen`;
    more.addEventListener("click", showNewest);
    $("neu").append(more);
  }
  $("neu").hidden = false;
}

// Tells people on the start page what became of their recipe. The answers come from einsendungen.yml.
function uploadResults() {
  const area = $("ergebnisse");
  const shown = new Map(); // number: the result on the page

  function seen(nummer, result, box) {
    const text = JSON.stringify(result);
    saveUploads(loadUploads().flatMap((upload) => {
      if (upload.nummer !== nummer) return [upload];
      return result.offen || result.rueckfrage ? [{ ...upload, gesehen: text }] : []; // these can still change
    }));
    box.remove();
  }

  function show(nummer, result) {
    const { online = [], vorhanden = [], aehnlich = [], offen, abgelehnt, grund, rueckfrage } = result;
    rememberRecipes(online.map(([slug]) => slug)); // the sender learns it here, not as news
    const box = document.createElement("section");
    box.className = "danke";
    box.dataset.nummer = nummer;
    const part = (title, recipes = []) => {
      const heading = document.createElement("b");
      heading.textContent = title;
      box.append(heading);
      for (const [slug, name] of recipes) {
        const link = document.createElement("a");
        link.href = `rezepte/${slug}.html`;
        link.textContent = name;
        // A question stays until it is answered or closed: people look at the recipe first.
        link.addEventListener("click", () => { if (!result.rueckfrage) seen(nummer, result, box); });
        box.append(link);
      }
    };
    if (online.length) part(online.length > 1 ? "Deine Rezepte sind online:" : "Dein Rezept ist online:", online);
    if (vorhanden.length) part(vorhanden.length > 1 ? "Diese Rezepte haben wir schon:" : "Dieses Rezept haben wir schon:", vorhanden);
    const some = box.childElementCount > 0;
    if (offen) part(some ? "Den Rest müssen wir noch prüfen." : "Dein Rezept müssen wir noch prüfen.");
    if (abgelehnt) part(some ? "Den Rest können wir so nicht aufnehmen." : "Dein Rezept können wir so nicht aufnehmen.");
    if (aehnlich.length) part(aehnlich.length > 1 ? "Ähnliche Rezepte haben wir schon:" : "Ein ähnliches Rezept haben wir schon:", aehnlich);
    const sentence = (text) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      box.append(paragraph);
    };
    if (grund) sentence(grund);
    if (rueckfrage) {
      part("Kannst du uns helfen?");
      sentence(rueckfrage);
      const answer = document.createElement("a");
      const about = online.length === 1 ? { rezept: online[0][1] } : {};
      const fields = Object.entries({ ...about, einsendung: nummer, seite: "antwort", rueckfrage });
      answer.href = `${area.dataset.formular}?${fields.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")}`;
      answer.className = "antworten";
      answer.textContent = "Antworten";
      answer.addEventListener("click", () => {
        saveUploads(loadUploads().map((upload) => (upload.nummer === nummer ? { ...upload, antwortet: JSON.stringify(result) } : upload)));
      });
      box.append(answer);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "OK";
    close.addEventListener("click", () => seen(nummer, result, box));
    box.append(close);
    area.querySelector(`[data-nummer="${nummer}"]`)?.remove();
    area.append(box);
  }

  // The thank-you stays until the result is there. After a reload, a shorter text takes its place for a day.
  function showWaiting(uploads, results) {
    const waiting = uploads.some(({ nummer, zeit, gesehen }) => !results[nummer] && !gesehen && Date.now() - zeit < 24 * 60 * 60 * 1000);
    const box = $("nachsehen").parentElement;
    if (waiting && box.hidden) {
      $("angekommen").hidden = true;
      $("wartet").hidden = false;
    }
    box.hidden = !waiting;
  }

  async function check() {
    const uploads = loadUploads();
    if (!uploads.length || document.visibilityState !== "visible") return true;
    let results;
    try {
      const answer = await fetch(`einsendungen.json?${Date.now()}`, { cache: "no-store" });
      results = await answer.json();
    } catch { return false; } // offline: the next check tries again
    showWaiting(uploads, results);
    for (const { nummer, gesehen } of uploads) {
      const text = JSON.stringify(results[nummer]);
      if (!text || text === gesehen || text === shown.get(nummer)) continue;
      shown.set(nummer, text);
      show(nummer, results[nummer]);
    }
    return true;
  }

  $("nachsehen").hidden = !loadUploads().length; // without a number there is nothing to look up
  $("nachsehen").addEventListener("click", async () => {
    $("nachsehen").disabled = true;
    const reached = await check();
    $("nachsehen").disabled = false;
    const time = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    $("nachgesehen").textContent = reached ? `Um ${time} Uhr nachgesehen: noch kein Ergebnis.` : "Gerade keine Verbindung. Bitte später noch einmal versuchen.";
  });

  document.addEventListener("visibilitychange", check);
  // While somebody waits on the page. Later on, opening the page is enough.
  setInterval(() => { if (loadUploads().some(({ zeit }) => Date.now() - zeit < 60 * 60 * 1000)) check(); }, 30 * 1000);
  return check;
}

// The shopping list lives in this browser only: recipes with their portions, what is ticked off,
// for each recipe the ingredients that are already there (vorhanden), and what people typed in themselves (eigene).
// For each product ticked off, quellen names the recipes that need it, with "" for own entries.
function emptyList() {
  return { rezepte: {}, erledigt: {}, vorhanden: {}, eigene: [], quellen: {} };
}

function loadList() {
  try {
    const list = JSON.parse(localStorage.getItem("einkaufsliste"));
    if (list?.rezepte && list.erledigt) return { ...emptyList(), ...list };
  } catch { /* storage blocked or unreadable */ }
  return emptyList();
}

function saveList(list) {
  try {
    localStorage.setItem("einkaufsliste", JSON.stringify(list));
    sendChanges();
    return true;
  } catch {
    return false;
  }
}

// A shared list is the same list on several phones. Each phone keeps its own copy and works without a connection.
// "gemeinsam" holds where the list is on the server (server, id), this phone's own mark there (geraet), whether somebody
// else has joined (zugesagt), and what the server had last (stand). Whatever differs from that was changed here and still
// has to be sent. So only single entries are sent, and changes made on two phones at once are both kept.
// After somebody ended it, it holds only beendet, until that was read.
function loadShared() {
  try {
    const shared = JSON.parse(localStorage.getItem("gemeinsam"));
    if (shared?.beendet || (shared?.id && shared.server && shared.stand)) return shared;
  } catch { /* storage blocked or unreadable */ }
  return null;
}

function saveShared(shared) {
  try {
    if (shared) localStorage.setItem("gemeinsam", JSON.stringify(shared));
    else localStorage.removeItem("gemeinsam");
    return true;
  } catch { return false; }
}

// One entry of a shared list as text, or undefined if it is not one: anyone with the link can write to the list.
function sharedPart(key, text) {
  const name = key.slice(2);
  const short = name.trim() && name.length <= 200; // longer names are too long for the server
  const lines = (value) => Array.isArray(value) && value.every((line) => typeof line === "string");
  const valid = {
    r: (value) => /^[a-z\d-]{1,100}$/.test(name) && value > 0 && value <= 1000 && typeof value === "number",
    v: (value) => /^[a-z\d-]{1,100}$/.test(name) && lines(value),
    e: (value) => short && Number.isInteger(value) && value > 0 && value <= 20,
    h: (value) => short && name !== "__proto__" && (typeof value === "string" || (value && typeof value === "object" && Object.values(value).every(Number.isFinite))),
    q: (value) => short && name !== "__proto__" && lines(value),
  }[key.slice(0, 2).replace(/:$/, "")];
  try {
    if (typeof text === "string" && text.length <= 10_000 && valid?.(JSON.parse(text))) return JSON.stringify(JSON.parse(text));
  } catch { /* no JSON */ }
  return undefined;
}

// The list as single entries: portions (r), what is there (v), own entries and how often (e), ticks (h) and their recipes (q).
function toParts(list) {
  const parts = {};
  const add = (kind, name, value) => {
    const text = sharedPart(`${kind}:${name}`, JSON.stringify(value));
    if (text !== undefined) parts[`${kind}:${name}`] = text;
  };
  for (const [slug, portions] of Object.entries(list.rezepte)) add("r", slug, portions);
  for (const [slug, lines] of Object.entries(list.vorhanden)) add("v", slug, lines);
  for (const line of new Set(list.eigene)) add("e", line, Math.min(list.eigene.filter((other) => other === line).length, 20));
  for (const [name, bought] of Object.entries(list.erledigt)) add("h", name, bought);
  for (const [name, recipes] of Object.entries(list.quellen)) add("q", name, [...recipes].sort());
  return parts;
}

function setPart(list, key, text) {
  const name = key.slice(2);
  const value = text === undefined ? undefined : JSON.parse(text);
  if (key[0] === "e") {
    const there = list.eigene.filter((line) => line === name).length;
    for (let count = there; count > (value || 0); count -= 1) list.eigene.splice(list.eigene.indexOf(name), 1);
    for (let count = there; count < (value || 0); count += 1) list.eigene.unshift(name);
    return;
  }
  const part = list[{ r: "rezepte", v: "vorhanden", h: "erledigt", q: "quellen" }[key[0]]];
  if (value === undefined) delete part[name];
  else part[name] = value;
}

// The server does not allow . $ # [ ] / in names.
const toServer = (key) => key.replace(/[.$#[\]/~\u0000-\u001f\u007f]/g, (sign) => `~${sign.charCodeAt(0).toString(16).padStart(2, "0")}`);
const fromServer = (key) => key.replace(/~([\da-f]{2})/g, (_, code) => String.fromCharCode(parseInt(code, 16)));

const listAddress = ({ server, id }, part = "") => `${server}/listen/${id}${part}.json`;

// Asks the server and returns its answer. Throws without a connection; error.status is set if the server refused.
async function askServer(address, method = "GET", content = undefined) {
  const body = content === undefined ? undefined : JSON.stringify(content);
  const answer = await fetch(address, { method, body, keepalive: Boolean(body) && body.length < 15_000, signal: AbortSignal.timeout(15_000) });
  if (!answer.ok) throw Object.assign(new Error("refused"), { status: answer.status });
  return answer.json();
}

// The list was ended on another phone. The one here stays as it is.
function sharingEnded(id) {
  if (loadShared()?.id === id && endSharing.id !== id) saveShared({ beendet: true });
}

// On the page of the list, live follows the changes of the others (see followShared). Elsewhere changes are only sent.
let live = null;

// Sends what was changed here. What cannot be sent now is sent the next time, because it still differs from "stand".
async function sendChanges() {
  if (sendChanges.busy) { sendChanges.again = true; return; }
  if (live && !live.ready) return;
  const shared = loadShared();
  if (!shared?.id) return;
  const here = toParts(loadList());
  const changed = [...new Set([...Object.keys(here), ...Object.keys(shared.stand)])].filter((key) => here[key] !== shared.stand[key]);
  if (!changed.length) return;
  sendChanges.busy = true;
  sendChanges.again = false;
  let sent = false;
  try {
    await askServer(listAddress(shared, "/e"), "PATCH", Object.fromEntries(changed.map((key) => [toServer(key), here[key] ?? null])));
    const now = loadShared();
    if (now?.id === shared.id) {
      // Unless the server has already told us something newer.
      for (const key of changed.filter((name) => now.stand[name] === shared.stand[name])) {
        if (here[key] === undefined) delete now.stand[key];
        else now.stand[key] = here[key];
      }
      saveShared(now);
      sent = true;
    }
  } catch (error) {
    if (error.status) {
      try { if (await askServer(listAddress(shared)) === null) sharingEnded(shared.id); } catch { /* later */ }
      live?.changed();
    }
  }
  sendChanges.busy = false;
  if (sent || sendChanges.again) return sendChanges();
}

// Takes over what changed on the server, except where the same entry was changed here and not sent yet.
// With all, parts is everything the server has.
function takeParts(id, parts, all) {
  const shared = loadShared();
  if (shared?.id !== id) return;
  const list = loadList();
  const here = toParts(list);
  const there = Object.fromEntries(Object.entries(parts ?? {}).map(([name, text]) => [fromServer(name), sharedPart(fromServer(name), text)]));
  for (const key of new Set([...Object.keys(there), ...(all ? Object.keys(shared.stand) : [])])) {
    if (here[key] === shared.stand[key]) setPart(list, key, there[key]);
    if (there[key] === undefined) delete shared.stand[key];
    else shared.stand[key] = there[key];
  }
  try { localStorage.setItem("einkaufsliste", JSON.stringify(list)); } catch { return; }
  saveShared(shared);
}

// Stays connected to the shared list while the page is visible. Calls changed after each change and whenever the connection
// comes or goes.
function followShared(changed) {
  let source = null;
  let id = null;
  let quiet, retry;
  live = { ready: false, late: false, changed, connect };

  function disconnect() {
    source?.close();
    source = null;
    live.ready = false;
    clearTimeout(quiet);
    clearTimeout(retry);
  }
  // The server says something every 30 seconds. If not, the phone has changed networks without noticing.
  function heard() {
    clearTimeout(quiet);
    quiet = setTimeout(connect, 45_000);
  }
  function take(type, { path, data }) {
    const place = path.split("/").filter(Boolean);
    if (!place.length && data === null) {
      sharingEnded(id);
      disconnect();
      return changed();
    }
    const changes = type === "put" ? [[place, data]] : Object.entries(data).map(([key, value]) => [[...place, ...key.split("/")], value]);
    for (const [[part, name], value] of changes) {
      const content = part === undefined ? value : { [part]: name === undefined ? value : { [name]: value } };
      if (part === undefined || part === "e") takeParts(id, content.e, name === undefined);
      const shared = loadShared();
      if (Object.keys(content.dabei ?? {}).some((mark) => mark !== shared?.geraet) && shared?.id === id && !shared.zugesagt) saveShared({ ...shared, zugesagt: true });
    }
    live.ready = true;
    live.late = false;
    clearTimeout(connect.late);
    changed();
    sendChanges();
  }
  function connect() {
    disconnect();
    const shared = loadShared();
    id = shared?.id;
    if (!id || document.visibilityState !== "visible") return;
    clearTimeout(connect.late);
    connect.late = setTimeout(() => { live.late = !live.ready; changed(); }, 5000);
    source = new EventSource(listAddress(shared));
    const own = source;
    for (const type of ["put", "patch"]) {
      source.addEventListener(type, (event) => {
        if (source !== own) return;
        heard();
        take(type, JSON.parse(event.data));
      });
    }
    source.addEventListener("keep-alive", heard);
    source.addEventListener("error", () => {
      if (source !== own) return;
      live.ready = false;
      clearTimeout(connect.late);
      connect.late = setTimeout(() => { live.late = !live.ready; changed(); }, 5000);
      if (source.readyState === EventSource.CLOSED) {
        clearTimeout(retry);
        retry = setTimeout(connect, 10_000);
      }
    });
    heard();
  }
  document.addEventListener("visibilitychange", connect);
  window.addEventListener("online", connect);
  window.addEventListener("offline", () => {
    if (!source) return;
    disconnect();
    live.late = true;
    changed();
  });
  window.addEventListener("pageshow", ({ persisted }) => { if (persisted) connect(); });
  window.addEventListener("pagehide", disconnect);
  window.addEventListener("storage", () => {
    if (loadShared()?.id !== id) connect(); // shared or ended in another tab
    else sendChanges(); // a tab that is still open from before this could be shared saves, but does not send
  });
  connect();
}

function randomName() {
  const signs = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(22)), (number) => signs[number % signs.length]).join("");
}

const forServer = (parts) => Object.fromEntries(Object.entries(parts).map(([key, text]) => [toServer(key), text]));

// Puts the list on the server. Nobody knows of it until the link is sent.
async function startSharing(server) {
  const shared = { server, id: randomName(), geraet: randomName(), zugesagt: false, stand: toParts(loadList()) };
  await askServer(listAddress(shared), "PUT", { start: { ".sv": "timestamp" }, dabei: { [shared.geraet]: true }, e: forServer(shared.stand) });
  if (!saveShared(shared)) throw new Error("storage blocked");
  live.connect();
}

// Joins the list of somebody else. merge gets the shared list and changes the one here. Returns false if it was ended.
async function joinSharing(server, id, merge) {
  const shared = { server, id, geraet: randomName(), zugesagt: true };
  const found = await askServer(listAddress(shared));
  if (!found) return false;
  await askServer(listAddress(shared, `/dabei/${shared.geraet}`), "PUT", true);
  const theirs = emptyList();
  for (const [name, text] of Object.entries(found.e ?? {})) {
    const part = sharedPart(fromServer(name), text);
    if (part !== undefined) setPart(theirs, fromServer(name), part);
  }
  if (!saveShared({ ...shared, stand: toParts(theirs) })) throw new Error("storage blocked");
  merge(theirs);
  live.connect();
  return true;
}

// Ends it for everyone: the copy on the server is deleted, and the link no longer works.
async function endSharing() {
  const shared = loadShared();
  endSharing.id = shared.id; // the server also tells this phone that the list is gone
  try {
    await sendChanges();
    await askServer(listAddress(shared), "DELETE");
  } catch (error) {
    endSharing.id = null;
    throw error;
  }
  if (loadShared()?.id === shared.id) saveShared(null);
  live.connect();
}

// "Only vegetarian" is chosen on the start page and stays on until it is switched off there.
function onlyVegetarian() {
  try { return localStorage.getItem("vegetarisch") === "ja"; } catch { return false; }
}

function setOnlyVegetarian(on) {
  try {
    if (on) localStorage.setItem("vegetarisch", "ja");
    else localStorage.removeItem("vegetarisch");
  } catch { /* storage blocked: only for this page */ }
}

// Also after going back and after changes in another tab.
function onListChange(update) {
  window.addEventListener("pageshow", update);
  window.addEventListener("storage", update);
}

// Calls back with 1 for a swipe to the left (next) and -1 for one to the right.
function onSwipe(action) {
  const edge = 30; // from here phones go back a page
  let start = null;
  document.addEventListener("touchstart", (event) => {
    const { clientX: x, clientY: y } = event.touches[0];
    const free = event.touches.length === 1 && x > edge && x < innerWidth - edge
      && !event.target.closest(".suche, select, dialog") && (visualViewport?.scale ?? 1) < 1.05;
    start = free ? { x, y, time: event.timeStamp } : null;
  }, { passive: true });
  document.addEventListener("touchcancel", () => { start = null; });
  document.addEventListener("touchend", (event) => {
    if (!start) return;
    const x = event.changedTouches[0].clientX - start.x;
    const y = event.changedTouches[0].clientY - start.y;
    if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y) && event.timeStamp - start.time < 700) action(x < 0 ? 1 : -1);
    start = null;
  });
}

// Words that contain a shorter one by chance: "Lauch" is not in garlic, and "Wein" not in pork.
// Fish sauce is no fish, and chopped nuts are no mince.
const notInside = { lauch: /knoblauch/g, reis: /[dkp]reis/g, wein: /schwein/g, fisch: /fischsauce/g, hack: /gehackt/g };

// A word counts from its beginning. Four letters or more may also stand inside it: "fleisch" finds "Hackfleisch".
// "Ei" must be a word of its own, because "ein" and "einfach" are everywhere.
function findsWord(text, term) {
  const trap = Object.keys(notInside).find((word) => word.startsWith(term));
  const left = trap ? text.replace(notInside[trap], " ") : text;
  if (` ${left} `.replace(/[^\p{L}\d]+/gu, " ").includes(/\bei$/.test(term) ? ` ${term} ` : ` ${term}`)) return true;
  return term.length > 3 && !term.includes(" ") && left.includes(term);
}

// "ohne Ei" stays together. It finds only recipes that say so themselves: a list of everything without eggs would
// look like a promise to people with an allergy, and the site can't keep it.
function searchTerms(typed) {
  const words = typed.normalize("NFC").toLowerCase().replaceAll("ß", "ss").split(/[^\p{L}\d]+/u).filter(Boolean).join(" ");
  return words.replace(/\bohne eiern?\b/g, "ohne ei").match(/\bohne \S+|\S+/g) ?? [];
}

const insideApp = () => Boolean(navigator.standalone) || matchMedia("(display-mode: standalone)").matches;

// What this browser knows about the app: "ja" if somebody said so, or when the app was last opened, because on Android it
// shares the browser's storage. After 30 days without the app it may be gone. Other sites at this address have their own name.
const installNote = {
  name: "lieblingsrezepte-installiert",
  read() {
    try {
      const note = localStorage.getItem(this.name);
      return note === "ja" || Date.now() - Number(note) < 30 * 24 * 60 * 60 * 1000;
    } catch { return false; }
  },
  write(note) {
    try {
      if (!note) localStorage.removeItem(this.name);
      else if (localStorage.getItem(this.name) !== "ja") localStorage.setItem(this.name, note);
    } catch { /* storage blocked: only for this page */ }
  },
};

// How to install the site as an app in this browser, or null where there is no point: on computers and in the app itself.
// Checked in December 2026 with the browsers' help pages. The words in quotes are those in the menus.
function installSteps() {
  const { userAgent: agent, maxTouchPoints: fingers } = navigator;
  if (insideApp()) return null;
  // Tablets often pretend to be a computer: an iPad says "Macintosh", one with Android "Linux".
  const disguised = fingers > 1 && matchMedia("(pointer: coarse)").matches;
  const iPad = /iPad/.test(agent) || (/Macintosh/.test(agent) && disguised);
  const apple = iPad || /iPhone|iPod/.test(agent);
  if (!apple && !/Android/.test(agent) && !(/Linux/.test(agent) && disguised)) return null;

  // Pages opened inside apps such as Instagram can't be installed.
  if (/Instagram|FBA[NV]|; wv\)/.test(agent) || (apple && !/Safari\//.test(agent))) {
    const browser = apple ? "In Safari" : "Im Browser";
    return { inside: true, steps: ["Das Menü dieser App öffnen, meist drei Punkte oben rechts.", `„${browser} öffnen“ wählen.`, "Dort noch einmal auf „Als App installieren“ tippen."] };
  }
  if (apple) {
    const other = /CriOS|FxiOS|EdgiOS|OPT\/|DuckDuckGo|GSA\//.test(agent);
    const version = other ? 0 : Number(agent.match(/Version\/(\d+)/)?.[1] ?? 0);
    let share = "Auf das Teilen-Symbol tippen: ein Quadrat mit einem Pfeil nach oben.";
    if (!iPad && version >= 27) share = "In der Adressleiste links auf das Menü mit den Strichen tippen, dann auf „Teilen“.";
    else if (!iPad && version === 26) share = "Neben der Adressleiste auf die drei Punkte tippen, dann auf „Teilen“.";
    return { apple, steps: [
      share,
      "„Zum Home-Bildschirm“ wählen. Fehlt es, erst auf „Mehr anzeigen“ tippen oder nach unten wischen.",
      version >= 26 ? "„Als Web-App öffnen“ eingeschaltet lassen und auf „Hinzufügen“ tippen." : "Auf „Hinzufügen“ tippen.",
    ] };
  }
  if (/SamsungBrowser/.test(agent)) return { steps: ["Unten rechts auf das Menü mit den drei Strichen tippen.", "„Seite hinzufügen zu“ wählen, dann „Startbildschirm“.", "Mit „Hinzufügen“ bestätigen."] };
  if (/Firefox/.test(agent)) return { steps: ["Auf das Menü mit den drei Punkten tippen.", "„App zum Startbildschirm hinzufügen“ wählen. Fehlt es, erst auf „Mehr“ tippen.", "Mit „Automatisch hinzufügen“ oder „Hinzufügen“ bestätigen."] };
  return { steps: ["Auf das Menü mit den drei Punkten tippen.", "„Installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.", "Mit „Installieren“ bestätigen."] };
}

function installButton() {
  if (insideApp()) installNote.write(Date.now());
  const how = installSteps();
  if (!how) return;
  const button = $("installieren");
  const guide = $("anleitung");
  let offer = null; // the browser's own install window, once it allows it. Chrome waits about 30 seconds.
  let found = false;

  function show(hide = installNote.read()) {
    button.hidden = found || hide;
    $("jetzt").hidden = !offer;
    guide.querySelector("ol").hidden = Boolean(offer);
  }
  function done() {
    offer = null;
    installNote.write("ja");
    show(true);
    guide.close();
  }
  async function install() {
    const current = offer;
    offer = null; // can be used only once
    guide.close();
    current.prompt();
    const { outcome } = await current.userChoice;
    if (outcome === "accepted") done();
    else show();
  }
  // Chrome on Android says if the app is there, also after it was removed.
  async function look() {
    if (document.visibilityState !== "visible") return;
    try { found = (await navigator.getInstalledRelatedApps?.() ?? []).length > 0; } catch { /* only in some browsers */ }
    show();
  }

  guide.querySelector("ol").append(...how.steps.map((step) => element("li", {}, element("p", { textContent: step }))));
  $("eigene-liste").hidden = !how.apple;
  $("erledigt").hidden = Boolean(how.inside);
  button.addEventListener("click", () => { if (offer) install(); else guide.showModal(); });
  $("jetzt").addEventListener("click", install);
  $("spaeter").addEventListener("click", () => guide.close());
  $("erledigt").addEventListener("click", done);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault(); // no banner of the browser, this button is enough
    offer = event;
    installNote.write(null);
    show(false); // browsers only offer it while the app is not there
  });
  window.addEventListener("appinstalled", done);
  window.addEventListener("storage", () => show());
  document.addEventListener("visibilitychange", look);
  look();
}

function startPage() {
  installButton();
  const checkResults = uploadResults();
  kitchenTimers();
  $("modus").addEventListener("click", modus.change);
  modus.show();
  const input = $("suche");
  const sorting = $("sortieren");
  const vegetarianSwitch = $("vegetarisch");
  let vegetarian = onlyVegetarian();
  const cards = [...document.querySelectorAll(".karte")];
  const tabs = [...document.querySelectorAll(".reiter button")];
  const params = new URLSearchParams(location.search);
  const allTags = new Set(cards.flatMap((card) => card.dataset.tags.split(" ")));
  let category = params.get("k") || "";
  if (!tabs.some((tab) => tab.dataset.kategorie === category)) category = "";
  input.value = params.get("q") || "";
  const newest = "neueste"; // the order the cards arrive in
  sorting.value = params.get("s") || newest;
  if (sorting.selectedIndex < 0) sorting.value = newest;

  // Equal ones are sorted by time, then by name.
  function sort() {
    const key = sorting.value;
    cards.sort((a, b) => a.dataset[key] - b.dataset[key] || a.dataset.zeit - b.dataset.zeit || a.dataset.name - b.dataset.name);
    document.querySelector(".karten").append(...cards);
    for (const count of document.querySelectorAll(".zutatenzahl")) count.hidden = key !== "zutaten";
  }

  function update() {
    const terms = searchTerms(input.value);
    let count = 0;
    for (const card of cards) {
      const hit = (!vegetarian || card.dataset.vegetarisch === "true")
        && (!category || card.dataset.kategorie === category)
        && terms.every((term) => (allTags.has(term) ? card.dataset.tags.split(" ").includes(term) : findsWord(card.dataset.suche, term)));
      card.hidden = !hit;
      count += hit;
    }
    for (const tab of tabs) tab.setAttribute("aria-pressed", tab.dataset.kategorie === category);
    $("anzahl").textContent = count === 1 ? "1 Rezept" : `${count} Rezepte`;
    vegetarianSwitch.checked = vegetarian;
    $("leer").hidden = count > 0;
    $("leer").firstElementChild.textContent = `Dazu gibt es noch kein ${vegetarian ? "vegetarisches " : ""}Rezept.`;
    $("zuruecksetzen").textContent = `Alle ${vegetarian ? "vegetarischen " : ""}Rezepte zeigen`;

    // Keep the filter in the address so that going back restores it.
    const query = new URLSearchParams();
    if (input.value.trim()) query.set("q", input.value.trim());
    if (category) query.set("k", category);
    if (sorting.value !== newest) query.set("s", sorting.value);
    history.replaceState(history.state, "", query.size ? `?${query}` : location.pathname);
  }

  input.addEventListener("input", update);
  sorting.addEventListener("change", () => { sort(); update(); });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") input.blur(); });
  // The top of the list, below the search that stays in view.
  const listTop = () => document.querySelector("main").offsetTop - document.querySelector(".suche").offsetHeight;
  function choose(tab) {
    category = tab.dataset.kategorie;
    update();
    scrollTo(0, Math.min(scrollY, listTop()));
    tab.scrollIntoView({ block: "nearest", inline: "center" });
  }
  for (const tab of tabs) tab.addEventListener("click", () => choose(tab));
  onSwipe((direction) => {
    const next = tabs[tabs.findIndex((tab) => tab.dataset.kategorie === category) + direction];
    if (!next) return;
    choose(next);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    document.querySelector(".karten").animate(
      [{ transform: `translateX(${direction * 3}rem)`, opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 180, easing: "ease-out" },
    );
  });
  if (category) tabs.find((tab) => tab.dataset.kategorie === category).scrollIntoView({ block: "nearest", inline: "center" });
  $("zuruecksetzen").addEventListener("click", () => { input.value = ""; category = ""; update(); });
  vegetarianSwitch.addEventListener("change", () => {
    vegetarian = vegetarianSwitch.checked;
    setOnlyVegetarian(vegetarian);
    update();
  });
  window.addEventListener("storage", () => { vegetarian = onlyVegetarian(); update(); });
  sort();
  update();

  // A page opened in the background has not been seen yet.
  async function announce() {
    if (document.visibilityState !== "visible") return;
    document.removeEventListener("visibilitychange", announce);
    await checkResults(); // first, so that senders don't get their own recipe as news
    announceRecipes(cards, () => {
      input.value = "";
      category = "";
      sorting.value = newest;
      sort();
      update();
      scrollTo(0, listTop());
    });
  }
  document.addEventListener("visibilitychange", announce);
  announce();

  onListChange(() => {
    const { rezepte, eigene } = loadList();
    const count = Object.keys(rezepte).length;
    const button = $("zur-liste");
    button.classList.toggle("leise", !count && !eigene.length);
    button.textContent = count ? `Einkaufsliste (${count})` : "Einkaufsliste";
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

// Half an egg or a quarter spoon can be measured, 1.18 can't. Only for amounts that differ from the recipe's own.
function roundAmount(value, step) {
  return step ? Math.max(step, Math.round(value / step) * step) : value;
}

// What plus (1) and minus (-1) lead to: one portion or tin more or less, for many pieces half a recipe.
// A recipe for a single tin or loaf can also be halved.
function nextCount(count, base, direction) {
  const step = base >= 12 ? base / 2 : 1;
  if (direction > 0) return (Math.floor(count / step) + 1) * step;
  if (base === 1 && count <= 1) return 0.5;
  return Math.max(Math.ceil(count / step) - 1, 1) * step;
}

// The list stores only portions of the original recipe, so 0.85 can mean one smaller tin.
// Find the tin that makes a whole or half number of cakes, the original one first.
function findTin(portions, original, sizes) {
  for (const size of [original, ...sizes]) {
    const count = portions / (size / original) ** 2;
    if (Math.abs(count * 2 - Math.round(count * 2)) < 1e-6) return { size, count: Math.round(count * 2) / 2 };
  }
  return { size: original, count: portions };
}

// "1 Portion", but "2 Portionen" and "2 Springformen".
function unitName(unit, count) {
  return count > 1 ? unit.replace(/^(?:Spring|Kasten)form\b/, "$&en") : unit.replace(/ortionen$/, "ortion");
}

function tinName(unit, size) {
  return unit.replace(/Ø \d+/, `Ø ${size}`);
}

// Suggest only vegetarian recipes for what is left over.
function hideMeatLeftovers() {
  for (const line of document.querySelectorAll("#reste p")) {
    const links = [...line.querySelectorAll('[data-vegetarisch="true"]')];
    if (links.length) line.querySelector("span").replaceChildren(...links.flatMap((link, index) => (index ? [", ", link] : [link])));
    else line.remove();
  }
  if (!document.querySelector("#reste p")) $("reste")?.remove();
}

function recipePage() {
  // Return to the filtered list instead of opening a fresh one.
  $("zurueck").addEventListener("click", (event) => {
    const lists = ["../", "../zuhause.html"].map((page) => new URL(page, location.href).pathname);
    if (!document.referrer) return;
    const from = new URL(document.referrer);
    if (from.origin === location.origin && lists.includes(from.pathname.replace(/index\.html$/, ""))) {
      event.preventDefault();
      history.back();
    }
  });

  if (onlyVegetarian()) hideMeatLeftovers();

  const { basis, rezept } = document.querySelector(".menge").dataset;
  // Phones reload a page that was in the background. The history entry keeps amounts, ticks and the step until then.
  const kept = history.state || {};
  const keep = (changes) => history.replaceState({ ...history.state, ...changes }, "");
  const base = Number(basis);
  const tins = [...document.querySelectorAll("[data-form]")];
  const originalTin = Number(document.querySelector(".formen")?.dataset.original);
  const unit = $("einheit").textContent;
  let portions = base; // of the original recipe
  let count = base; // of what the counter shows, for a cake the number of tins
  let tin = originalTin;
  function scale(next, nextTin = tin) {
    count = Math.max(next, Math.min(1, base / 2));
    tin = nextTin;
    portions = tin ? count * (tin / originalTin) ** 2 : count;
    $("portionen").textContent = formatAmount(count);
    $("einheit").textContent = unitName(unit, count);
    for (const amount of document.querySelectorAll("[data-menge]")) {
      const value = amount.dataset.menge * portions / base;
      const step = Number(amount.dataset.rundung);
      // Another tin gives crooked factors, so eggs are rounded to halves there; otherwise quarters are close enough.
      const exact = portions === base;
      const shown = exact ? value : roundAmount(value, step < 1 && (tin === originalTin || !tin) ? Math.min(step, 0.25) : step);
      amount.textContent = formatAmount(shown);
      // Of "1–2 Eier" the second number decides, which comes last.
      const word = amount.parentElement.querySelector("[data-eins]");
      if (word) word.textContent = shown > 1 ? word.dataset.viele : word.dataset.eins;
    }
    document.querySelector('[data-schritt="-1"]').disabled = nextCount(count, base, -1) >= count;
    if (tin) showTin();
    showListButton();
  }
  function showTin() {
    for (const button of tins) button.setAttribute("aria-pressed", Number(button.dataset.form) === tin);
    $("backzeit").hidden = tin === originalTin;
    $("backzeit").textContent = tin < originalTin
      ? `Die Backzeit gilt für ${originalTin} cm. Der kleinere Kuchen ist meist früher fertig.`
      : `Die Backzeit gilt für ${originalTin} cm. Der größere Kuchen braucht meist etwas länger.`;
  }
  // A tick means "already there", so the ingredient stays off the shopping list. Water is never on it.
  const lines = [...document.querySelectorAll("#zutaten [data-zeile]")];
  const ticked = () => lines.filter((line) => line.checked).map((line) => line.dataset.zeile);
  function compareWithList() {
    const { rezepte, vorhanden } = loadList();
    const there = ticked();
    const before = lines.map((line) => line.dataset.zeile).filter((line) => vorhanden[rezept]?.includes(line));
    const listed = rezepte[rezept];
    const sameLines = there.join("\n") === before.join("\n");
    return { there, listed, sameLines, same: listed === portions && sameLines };
  }
  function showListButton() {
    const { there, listed, sameLines, same } = compareWithList();
    const count = Object.keys(loadList().rezepte).length;
    const nothing = there.length === lines.length;
    $("einkaufen").textContent = nothing ? (listed ? "Von der Einkaufsliste nehmen" : "Alles schon da")
      : same ? "✓ Auf der Einkaufsliste"
      : listed ? (sameLines ? "Menge auf der Einkaufsliste ändern" : "Einkaufsliste ändern")
      : "Fehlendes auf die Einkaufsliste";
    $("einkaufen").disabled = nothing && !listed;
    $("einkaufen").setAttribute("aria-pressed", same);
    $("zur-liste").textContent = count ? `Einkaufsliste (${count})` : "Einkaufsliste";
  }
  // Cook the amount that was bought: if this page showed the amount on the list and it was changed there, change it here too.
  let listAmount = kept.liste;
  function followList() {
    const listed = loadList().rezepte[rezept];
    const follow = listed && listed !== portions && listAmount === portions;
    if (follow) showPortions(listed);
    rememberListAmount(listed);
    if (follow) keepAmounts();
    showListButton();
  }
  function rememberListAmount(amount) {
    listAmount = amount;
    keep({ liste: amount });
  }
  // What was in the basket only for this recipe has to be bought again when it returns to the list another day.
  // Whoever just tapped the button by mistake gets the ticks back.
  let removedTicks = {};
  function removeTicks(list) {
    removedTicks = {};
    for (const [name, needed] of Object.entries(list.quellen)) {
      if (!needed.includes(rezept)) continue;
      list.quellen[name] = needed.filter((slug) => slug !== rezept);
      if (list.quellen[name].length) continue;
      if (name in list.erledigt) removedTicks[name] = list.erledigt[name];
      delete list.erledigt[name];
      delete list.quellen[name];
    }
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") removedTicks = {}; });
  $("einkaufen").addEventListener("click", () => {
    const list = loadList();
    const { there, same } = compareWithList();
    delete list.vorhanden[rezept];
    if (same || there.length === lines.length) {
      delete list.rezepte[rezept];
      removeTicks(list);
    } else {
      list.rezepte[rezept] = portions;
      list.erledigt = { ...removedTicks, ...list.erledigt };
      removedTicks = {};
      if (there.length) list.vorhanden[rezept] = there;
    }
    if (saveList(list)) {
      rememberListAmount(list.rezepte[rezept]);
      showListButton();
    } else $("einkaufen").textContent = "Geht in diesem Browser nicht";
  });
  onListChange(followList);
  const keepAmounts = () => keep({ menge: count, form: tin, haken: ticked(), liste: listAmount });
  $("zutaten").addEventListener("change", () => { showListButton(); keepAmounts(); });
  // Coming from "Kochen, was da ist", what was found there is ticked.
  const url = new URL(location.href);
  const found = (url.searchParams.get("da") || "").split(",").map((index) => (index && lines[index])).filter(Boolean);
  if (url.searchParams.has("da")) {
    url.searchParams.delete("da");
    history.replaceState(history.state, "", url);
  }
  const there = kept.haken || [...(loadList().vorhanden[rezept] || []), ...found.map((line) => line.dataset.zeile)];
  for (const line of lines) line.checked = there.includes(line.dataset.zeile);
  for (const button of tins) button.addEventListener("click", () => { scale(count, Number(button.dataset.form)); keepAmounts(); });
  for (const button of document.querySelectorAll("[data-schritt]")) {
    button.addEventListener("click", () => { scale(nextCount(count, base, Number(button.dataset.schritt))); keepAmounts(); });
  }
  function showPortions(amount) {
    if (!originalTin) return scale(amount);
    const found = findTin(amount, originalTin, tins.map((button) => Number(button.dataset.form)));
    scale(found.count, found.size);
  }
  if (kept.menge) scale(kept.menge, kept.form || originalTin);
  else showPortions(loadList().rezepte[rezept] || base);
  const screenOn = keepScreenOn();
  cookingMode(screenOn, kitchenTimers(rezept, screenOn), { kept, keep, keepAmounts });
}

// The times named in a step, in minutes. Of "50 bis 60 Minuten" the shorter one, to look in time.
function timesIn(text) {
  const number = "(\\d+(?:,\\d+)?)";
  const pattern = new RegExp(`${number}(?:\\s*(?:bis|-|–)\\s*\\d+(?:,\\d+)?)?\\s*(Minute|Stunde)n?(?:\\s+(?:und\\s+)?(\\d+)\\s*Minuten?)?`, "g");
  const times = [...text.matchAll(pattern)].map(([, first, unit, rest]) =>
    Number(first.replace(",", ".")) * (unit === "Stunde" ? 60 : 1) + Number(rest || 0));
  return [...new Set(times)];
}

function minutesText(minutes) {
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} Std.`, minutes % 60 && `${minutes % 60} Min.`].filter(Boolean).join(" ");
}

// Timers go on when cooking mode is closed, the page is reloaded or another page of the site is opened.
// All pages share one list, so that two dishes can be timed at once. A web page can ring only while it is open.
function kitchenTimers(recipe, screenOn) {
  const title = recipe && document.querySelector("h1").textContent;
  const list = $("timer");
  const ringFor = 60_000;
  let timers = [];
  let ticking = 0;
  let audio = null;
  let lastRing = 0;
  let offered = []; // the buttons of the step on screen

  function load() {
    try {
      const stored = JSON.parse(localStorage.getItem("timer"));
      // One that ended long ago was forgotten, not missed.
      timers = Array.isArray(stored) ? stored.filter((timer) => timer.ende > Date.now() - 3_600_000) : [];
    } catch { /* storage blocked or unreadable: keep those of this page */ }
  }

  function save() {
    try {
      if (timers.length) localStorage.setItem("timer", JSON.stringify(timers));
      else localStorage.removeItem("timer");
    } catch { /* works without, until the page is closed */ }
  }

  // Phones allow sound only after a tap, so this is called from the button that starts a timer.
  function prepareSound() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = "playback"; // also with the iPhone's mute switch on
      audio ||= new AudioContext();
      audio.resume();
    } catch { /* silent, but still visible */ }
  }

  function ring() {
    navigator.vibrate?.([300, 150, 300]);
    if (!audio) return;
    audio.resume();
    for (const delay of [0, 0.25, 0.5]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime + delay;
      tone.frequency.value = 880;
      volume.gain.setValueAtTime(0.5, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
      tone.connect(volume).connect(audio.destination);
      tone.start(start);
      tone.stop(start + 0.2);
    }
  }

  const name = (timer) => (timer.rezept === recipe ? `Schritt ${timer.schritt}` : timer.titel);

  function clock(milliseconds) {
    const seconds = Math.ceil(milliseconds / 1000);
    const parts = [Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, "0"));
    return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${parts.join(":")}` : parts.join(":");
  }

  function tick() {
    const now = Date.now();
    for (const [index, timer] of timers.entries()) {
      const row = list.children[index];
      const over = timer.ende <= now;
      row.classList.toggle("fertig", over);
      row.querySelector("b").textContent = over ? "Zeit ist um" : clock(timer.ende - now);
      row.querySelector(".aus").textContent = over ? "OK" : "Stopp";
      if (over && !timer.gemeldet) {
        timer.gemeldet = true;
        row.querySelector("[role=alert]").textContent = `${name(timer)}: Zeit ist um`;
      }
    }
    if (timers.some((timer) => timer.ende <= now && now - timer.ende < ringFor) && now - lastRing > 1900) {
      lastRing = now;
      ring();
    }
  }

  function show() {
    list.hidden = !timers.length;
    if ($("klingelt")) $("klingelt").hidden = !timers.length;
    list.replaceChildren(...timers.map((timer) => {
      const row = document.createElement("li");
      row.innerHTML = '<span></span><b role="timer"></b><button type="button" class="mehr">+1 Min.</button>'
        + '<button type="button" class="aus"></button><i role="alert"></i>';
      row.firstElementChild.textContent = name(timer);
      row.querySelector(".mehr").addEventListener("click", () => {
        prepareSound();
        timer.ende = Math.max(timer.ende, Date.now()) + 60_000;
        timer.gemeldet = false;
        update();
      });
      row.querySelector(".aus").addEventListener("click", () => {
        timers = timers.filter((other) => other !== timer);
        update();
      });
      return row;
    }));
    clearInterval(ticking);
    if (timers.length) ticking = setInterval(tick, 250);
    tick();
    screenOn?.set("timer", timers.length > 0);
    showOffered();
  }

  // A time that is already running can't be started twice.
  function showOffered() {
    for (const { button, step, minutes } of offered) {
      button.disabled = timers.some((timer) => timer.rezept === recipe && timer.schritt === step && timer.minuten === minutes);
    }
  }

  function update() {
    save();
    show();
  }

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
  onListChange(() => { load(); show(); }); // the list of timers, changed on another page
  document.addEventListener("click", () => { if (timers.length && !audio) prepareSound(); });
  load();
  show();

  return {
    moveTo(place) { place.append(list); },
    // The buttons for the times a step names.
    buttons(step, text) {
      offered = timesIn(text).map((minutes) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `Timer ${minutesText(minutes)}`;
        button.addEventListener("click", () => {
          prepareSound();
          timers.push({ rezept: recipe, titel: title, schritt: step, minuten: minutes, ende: Date.now() + minutes * 60_000 });
          update();
        });
        return { button, step, minutes };
      });
      showOffered();
      return offered.map(({ button }) => button);
    },
  };
}

// The switch, cooking mode and running timers can each ask for the screen to stay on;
// it may turn off again only when none of them does.
function keepScreenOn() {
  const button = $("anlassen");
  const wanted = new Set();
  let lock = null;
  let pending = false;

  function show() {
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
      if (wanted.delete("schalter")) {
        const label = button.nextSibling;
        const text = label.data;
        button.checked = false;
        label.data = "Geht gerade nicht";
        setTimeout(() => { label.data = text; }, 3000);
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

  button.parentElement.hidden = !navigator.wakeLock;
  button.addEventListener("change", () => set("schalter", button.checked));
  document.addEventListener("visibilitychange", update);
  return { set };
}

function cookingMode(screenOn, timers, { kept, keep, keepAmounts }) {
  const dialog = $("kochmodus");
  const steps = [...document.querySelectorAll(".schritte li p")];
  const ingredients = $("zutaten");
  const lines = [...ingredients.querySelectorAll("li")];
  const home = ingredients.parentElement;
  const feedback = document.querySelector(".rueckmeldung.neu"); // only while nobody has confirmed the recipe
  const pages = steps.length + (feedback ? 1 : 0); // a last page asks how it went
  let current = Math.min(kept.schritt || 0, pages - 1);
  let showList = false;
  let leaving = false; // a double tap must not go back twice, which would leave the recipe

  // What this step needs, with the amounts as converted above, and its timers.
  function details(step) {
    const parts = [];
    const used = step.parentElement.dataset.zutaten;
    if (used) {
      const list = document.createElement("ul");
      list.className = "dazu";
      list.setAttribute("aria-label", "Zutaten für diesen Schritt");
      for (const index of used.split(" ")) {
        const item = document.createElement("li");
        item.append(...lines[index].querySelector("span").cloneNode(true).childNodes);
        list.append(item);
      }
      parts.push(list);
    }
    const buttons = timers.buttons(current + 1, step.textContent);
    if (buttons.length) {
      const row = document.createElement("div");
      row.className = "zeiten";
      row.append(...buttons);
      parts.push(row);
    }
    const note = $("backzeit");
    if (note && !note.hidden && /\bbacken\b/i.test(step.textContent)) {
      const text = document.createElement("p");
      text.className = "backzeit";
      text.textContent = note.textContent;
      parts.push(text);
    }
    return parts;
  }

  function lastPage() {
    const page = feedback.cloneNode(true);
    page.className = "seite";
    page.querySelector("h2").textContent = "Guten Appetit!";
    page.querySelector("a").target = "_blank"; // timers ring only while this page stays open
    return page;
  }

  function show() {
    const atEnd = current === steps.length;
    // The real list moves into the dialog, so ticks and amounts stay in sync.
    if (showList) $("schritt").replaceChildren(ingredients);
    else if (atEnd) {
      home.append(ingredients);
      $("schritt").replaceChildren(lastPage());
    } else {
      home.append(ingredients);
      const text = steps[current].cloneNode(true);
      text.className = "gross";
      const page = document.createElement("div");
      page.className = "seite";
      page.append(text, ...details(steps[current]));
      $("schritt").replaceChildren(page);
    }
    $("schritt").scrollTop = 0;
    keep({ schritt: current });
    $("stand").textContent = showList ? "Zutaten" : atEnd ? "Fertig" : `Schritt ${current + 1} von ${steps.length}`;
    $("vor").disabled = showList || current === 0;
    $("liste").textContent = showList ? "Zum Schritt" : "Zutaten";
    $("liste").disabled = atEnd;
    $("weiter").disabled = showList;
    $("weiter").textContent = atEnd ? "Beenden" : current === steps.length - 1 ? "Fertig" : "Weiter";
  }

  function leave() {
    if (leaving) return;
    leaving = true;
    history.back();
  }

  function close() {
    home.append(ingredients);
    timers.moveTo($("timer-seite"));
    if (dialog.open) dialog.close();
    screenOn.set("kochmodus", false);
  }

  function open() {
    showList = false;
    leaving = false;
    if (!dialog.open) dialog.showModal();
    timers.moveTo($("timer-kochmodus"));
    show();
    $("schritt").focus();
    screenOn.set("kochmodus", true);
  }

  $("kochen").addEventListener("click", () => {
    if (current === steps.length) current = 0;
    // A history entry lets the phone's back gesture leave cooking mode only.
    history.pushState({ ...history.state, kochmodus: true }, "");
    open();
  });
  $("schliessen").addEventListener("click", leave);
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); leave(); });
  dialog.addEventListener("close", close);
  window.addEventListener("popstate", (event) => {
    if (event.state?.kochmodus) open();
    else close();
    // The entry we came to may hold older values than the page.
    keepAmounts();
    keep({ schritt: current });
  });
  $("vor").addEventListener("click", () => { current -= 1; show(); });
  $("liste").addEventListener("click", () => { showList = !showList; show(); });
  $("weiter").addEventListener("click", () => {
    if (leaving) return;
    if (current === pages - 1) { current = 0; leave(); return; }
    current += 1;
    show();
  });
  if (kept.kochmodus) open(); // reloaded while cooking
}

// Nobody sells egg yolks: yolks and whites of one recipe come from the same eggs.
function wholeEggs(parts) {
  const isPart = (part) => ["Eigelb", "Eiweiß"].includes(part.name) && part.menge !== null;
  const separate = parts.filter(isPart);
  if (!separate.length) return parts;
  const sum = (name) => separate.filter((part) => part.name === name).reduce((total, part) => total + part.menge, 0);
  return [...parts.filter((part) => !isPart(part)), {
    ...separate[0], name: "Ei", mehrzahl: "Eier", text: "Eier", menge: Math.max(sum("Eigelb"), sum("Eiweiß")),
    hinweis: "Eigelb und Eiweiß eingerechnet",
    wunsch: separate.every((part) => part.wunsch),
  }];
}

// A single word is a noun, so it starts with a capital: "ananassaft".
const asNoun = (text) => (/^\p{Ll}[^\p{Lu}\s]*$/u.test(text) ? text[0].toUpperCase() + text.slice(1) : text);

// Read what somebody typed in, such as "2 Zwiebeln", "500g Mehl" or "Milch 1 l", like a line of a recipe.
// Whatever is not understood stays a name without an amount.
function readOwn(line, { eigeneEinheiten, namen }) {
  const number = "(?:\\d+\\s+)?\\d+\\s*/\\s*[1-9]\\d*|(?:\\d+\\s*)?[¼⅓½⅔¾]|\\d+(?:[.,]\\d+)?";
  const signs = { "¼": " 1/4", "⅓": " 1/3", "½": " 1/2", "⅔": " 2/3", "¾": " 3/4" };
  // "1 1/2" and "1½" are the sum of their parts.
  const value = (text) => text.replace(/[¼⅓½⅔¾]/, (sign) => signs[sign]).replace(/\s*\/\s*/, "/").trim().split(/\s+/).reduce((sum, part) => {
    const [top, bottom = 1] = part.split("/").map((digits) => Number(digits.replace(/\.(?=\d{3}$)/, "").replace(",", ".")));
    return sum + top / bottom;
  }, 0);
  const find = (table, word) => (Object.hasOwn(table, word.toLowerCase()) ? table[word.toLowerCase()] : undefined);
  const known = (name) => find(namen, name) ?? find(namen, name.replace(/[()]/g, "")); // also "Mandeln (gemahlen)"
  const unitOf = (word) => find(eigeneEinheiten, word);
  const part = (name, amount, [unit, factor], front) => {
    const [one, many] = known(name) ?? [name.toLowerCase(), asNoun(name)];
    return {
      name: one, mehrzahl: many, text: asNoun(name), menge: amount === null ? null : amount * factor, einheit: unit,
      hinweis: "", wunsch: false, zeile: line, vorn: front,
    };
  };

  const front = line.match(new RegExp(`^(?:(?:${number})\\s*[-–]\\s*)?(${number})(\\s*[x×]\\s+|\\s*)(\\p{L}.*)$`, "iu"));
  if (front && value(front[1])) {
    const [, amount, space, rest] = front;
    const [, word, name] = rest.match(/^(\S+)\s+(.+)$/) ?? [];
    const unit = word && unitOf(word);
    if (unit) return part(name, value(amount), unit, line.slice(0, -name.length).trim());
    if (space) return part(rest, value(amount), ["", 1], line.slice(0, -rest.length).trim());
  }
  // The amount at the end only for products we know: "Müllbeutel 35 l" and "Mehl 405" are names.
  const back = line.match(new RegExp(`^(.+?)\\s+(${number})\\s*(\\p{L}+\\.?)?$`, "iu"));
  if (back && known(back[1]) && value(back[2])) {
    const unit = back[3] ? unitOf(back[3]) : value(back[2]) < 100 && ["", 1];
    if (unit) return part(back[1], value(back[2]), unit, "");
  }
  return part(line, null, ["", 1], "");
}

// For comparing what people type: "creme fraiche" for Crème fraîche, "Weisskohl" for Weißkohl.
const plain = (text) => text.toLowerCase().replaceAll("ß", "ss").normalize("NFD").replace(/\p{M}/gu, "");

// Returns a function that completes what is being typed: "2 zwi" becomes "2 Zwiebeln".
// Where useful is given, only products it accepts are suggested.
function suggestions(data, useful = () => true) {
  const products = new Map();
  const learn = (one, many, spelling) => {
    const text = many === `${one}e` ? one : many; // of these, one is usually enough: Brot, Blumenkohl
    if (!products.has(one)) products.set(one, { one, many, text, names: [one, many].map(plain), said: [], others: [], uses: 0 });
    if (!spelling.includes(" ")) products.get(one).others.push(plain(spelling)); // Karotten, but not "kleine Möhren"
  };
  for (const name of data.vorschlaege) {
    const [one, many] = data.namen[name.toLowerCase()] ?? [name, name];
    learn(one, many, name);
    if (![one, many].includes(name)) { // Sprudel for Mineralwasser
      products.get(one).said.push(name);
      products.get(one).names.push(plain(name));
    }
  }
  for (const [spelling, [one, many]] of Object.entries(data.namen)) {
    learn(one, many, spelling);
  }
  for (const recipe of Object.values(data.rezepte)) for (const item of recipe.zutaten) products.get(item.name).uses += 1;
  for (const [key, { one, many }] of products) if (!useful({ name: one, mehrzahl: many })) products.delete(key);

  return (line) => {
    const { text, menge, einheit, vorn } = readOwn(line, data);
    const start = plain(text);
    if (start.length < 2 || (menge !== null && !vorn)) return [];
    const complete = [...products.values()].some(({ names }) => names.includes(start));
    // Short names and those the recipes often use come first.
    const weight = ({ text: name, uses }) => name.length - uses;
    const rank = ({ one, many, names, others }) => {
      if ([one, many].some((name) => name.toLowerCase().startsWith(text.toLowerCase()))) return 0;
      if (names.some((name) => name.startsWith(start))) return 0.5; // "kase" for Käse
      if (names.some((name) => name.includes(` ${start}`))) return 1;
      if (others.some((name) => name.startsWith(start))) return 2;
      return start.length > 2 && !complete && names.some((name) => name.includes(start)) ? 3 : 4;
    };
    const label = ({ one, many, text: name, said }) => {
      const word = said.find((other) => plain(other).startsWith(start));
      const counted = menge !== null && !einheit;
      if (word && !(counted && plain(one).startsWith(start))) return word; // but "2 knob" becomes "2 Knoblauchzehen"
      return counted ? (menge > 1 ? many : one) : name;
    };
    return [...products.values()].map((product) => [rank(product), product]).filter(([place]) => place < 4)
      .sort(([a, one], [b, other]) => a - b || weight(one) - weight(other) || one.text.localeCompare(other.text, "de"))
      .slice(0, 4).map(([, product]) => `${vorn} ${label(product)}`.trim())
      .filter((suggestion) => suggestion !== line);
  };
}

// The section of the shop where a product is, as its place in data.abteilungen. Of a name we don't know, the end tells most:
// "Kirschsaft" is a juice, "rote Zwiebeln" are onions. What is left comes last.
function sectionOf(name, data) {
  const { abteilungen, abteilung, namen } = data;
  const text = name.toLowerCase().replace(/\s*\(.*$/, "");
  const find = (word) => {
    if (Object.hasOwn(abteilung, word)) return abteilung[word];
    return Object.hasOwn(namen, word) ? abteilung[namen[word][0].toLowerCase()] : undefined;
  };
  const known = find(text);
  if (known !== undefined) return known;
  if (/^(tk|tiefkühl|tiefgekühlt)/.test(text)) return find("tiefkühlgemüse");
  const ends = [...Object.keys(abteilung), ...Object.keys(namen)].filter((word) => (
    text.endsWith(word) && (word.length > 3 || text.endsWith(` ${word}`)) && find(word) !== undefined));
  if (ends.length) return find(ends.reduce((a, b) => (b.length > a.length ? b : a)));
  // Notes often follow the name: "Zitronensaft viel", "Milch, fettarm".
  return text.includes(" ") ? sectionOf(text.replace(/[\s,]+\S*$/, ""), data) : abteilungen.length;
}

// Add up the ingredients of all recipes on the list and what people typed in.
function addUp(list, data) {
  const { einheiten, rezepte } = data;
  const items = new Map();
  function add(part, amount) {
    if (!items.has(part.name)) items.set(part.name, { ...part, mengen: new Map(), quellen: new Set(), hinweise: new Set(), wunsch: true, eigene: [] });
    const item = items.get(part.name);
    if (amount !== null) item.mengen.set(part.einheit, (item.mengen.get(part.einheit) || 0) + amount);
    else item.ohneMenge = true;
    if (part.hinweis) item.hinweise.add(part.hinweis);
    item.wunsch &&= part.wunsch;
    return item;
  }
  for (const [slug, portions] of Object.entries(list.rezepte)) {
    const recipe = rezepte[slug];
    if (!recipe) continue; // see recipeRow
    for (const part of wholeEggs(recipe.zutaten.filter((item) => !list.vorhanden[slug]?.includes(item.zeile)))) {
      const item = add(part, part.menge === null ? null : part.menge * portions / recipe.portionen);
      item.imRezept = true;
      item.quellen.add(slug);
    }
  }
  list.eigene.forEach((line, place) => {
    const part = readOwn(line, data);
    const item = add(part, part.menge);
    item.platz ??= place;
    item.quellen.add("");
    item.eigene.push(part);
  });

  function amountText(amount, unit) {
    if (unit === "g" || unit === "ml") {
      if (amount < 1000) return `${formatAmount(roundAmount(amount, 1))} ${unit}`;
      const large = (amount / 1000).toLocaleString("de-DE", { maximumFractionDigits: 2 });
      return `${large} ${unit === "g" ? "kg" : "l"}`;
    }
    if (["EL", "TL"].includes(unit)) return `${formatAmount(roundAmount(amount, 0.25))} ${unit}`;
    // Nobody sells half an onion or a quarter of a bunch.
    const whole = Math.ceil(amount - 0.01);
    return unit ? `${whole} ${whole === 1 ? unit : einheiten[unit]}` : String(whole);
  }

  return [...items.values()].map((item) => {
    const own = item.eigene;
    // For the tick, before anything is converted for display.
    const always = { abteilung: sectionOf(item.name, data), schluessel: item.name, kennungen: [...new Set([item.name, ...own.map((part) => part.text.toLowerCase())])], bedarf: Object.fromEntries(item.mengen), quellen: [...item.quellen], platz: item.platz };
    // A single entry stays as it was typed in.
    if (own.length === 1 && !item.imRezept) {
      const [{ zeile, vorn }] = own;
      return {
        ...always, menge: vorn, name: asNoun(zeile.slice(vorn.length).trim()), hinweis: "", vorrat: false, eigen: "", eintrag: zeile,
      };
    }
    // Roughly right for ml and for g, and rather too much than too little.
    for (const unit of ["ml", "g"].filter((name) => item.mengen.has(name))) {
      for (const [spoon, size] of [["EL", 15], ["TL", 5]]) {
        item.mengen.set(unit, item.mengen.get(unit) + (item.mengen.get(spoon) || 0) * size);
        item.mengen.delete(spoon);
      }
    }
    if (item.mengen.size > 1) item.mengen.delete("Prise");
    // Spoonfuls and pinches usually come from the cupboard.
    // What somebody typed in is missing for sure.
    const stock = !own.length && [...item.mengen.keys()].every((unit) => ["EL", "TL", "Prise"].includes(unit));
    if (stock && item.ohneMenge) item.mengen.clear();
    if (item.mengen.size > 1 && item.mengen.has("")) {
      item.mengen.set("Stück", (item.mengen.get("Stück") || 0) + item.mengen.get(""));
      item.mengen.delete("");
    }
    const units = [...item.mengen.keys()];
    const single = units.length === 1 && units[0] === "" && item.mengen.get("") <= 1.01;
    const hints = [...item.hinweise];
    if (item.wunsch) hints.unshift("nach Wunsch");
    if (!stock && item.ohneMenge && units.length) hints.push("etwas mehr einplanen");
    return {
      ...always,
      menge: units.map((unit) => amountText(item.mengen.get(unit), unit)).join(" + "),
      name: !units.length ? item.text : single ? item.name : item.mehrzahl,
      hinweis: hints.join(", "),
      vorrat: stock,
      eigen: item.imRezept ? own.filter((part) => part.menge !== null).map((part) => part.zeile).join(", ") : "",
      eintrag: own.map((part) => part.zeile).join(", "),
    };
  }).sort((a, b) => a.abteilung - b.abteilung || a.name.localeCompare(b.name, "de"));
}

// A link that carries the whole list, so that somebody else can tick it off on their phone. It holds a copy: later
// changes stay on each phone. What follows the # is never sent to a server.
function listLink(list, done) {
  const content = JSON.stringify([list.rezepte, list.vorhanden, list.eigene, done]);
  const code = btoa(String.fromCharCode(...new TextEncoder().encode(content)));
  const safe = code.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `${location.origin}${location.pathname}#liste=${safe}&v=1`; // a "-" at the end would not be part of the link in chats
}

// Reads such a link. Returns null without one, and false if it is damaged. Anyone can write a link, so nothing is taken on trust.
function sentList() {
  if (!location.hash.startsWith("#liste=")) return null;
  try {
    const [, code] = location.hash.match(/^#liste=([\w-]+)&v=1$/);
    const bytes = Uint8Array.from(atob(code.replaceAll("-", "+").replaceAll("_", "/")), (sign) => sign.charCodeAt(0));
    const [rezepte, vorhanden, eigene, erledigt] = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const lines = (value, longest = 200) => (Array.isArray(value) ? value : [])
      .filter((line) => typeof line === "string" && line.trim() && line.length <= longest).slice(0, 300);
    const recipes = Object.entries(rezepte).filter(([slug, portions]) => /^[a-z\d-]{1,100}$/.test(slug) && portions > 0 && portions <= 1000);
    const there = recipes.map(([slug]) => [slug, lines(vorhanden?.[slug])]).filter(([, found]) => found.length);
    const list = {
      ...emptyList(), rezepte: Object.fromEntries(recipes), vorhanden: Object.fromEntries(there), eigene: lines(eigene, 80),
    };
    return recipes.length || list.eigene.length ? { list, done: lines(erledigt) } : false;
  } catch { return false; }
}

function element(tag, properties, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

// The field for typing in products, with suggestions. Calls add with each line that is chosen.
function entryField(data, add, useful) {
  const typed = () => $("eintrag").value.trim().replace(/\s+/g, " ");
  const suggest = suggestions(data, useful);
  const products = new Set([...Object.keys(data.namen), ...data.vorschlaege.map((name) => name.toLowerCase())]);
  // The typed text itself is always among the entries, so that everything is added in the same way: by a tap on it.
  function showSuggestions() {
    const text = typed();
    const lines = suggest(text);
    const entry = (line, label = line) => {
      const button = element("button", { type: "button" }, label);
      button.addEventListener("click", () => choose(line));
      return element("li", {}, button);
    };
    const entries = lines.map((line) => entry(line));
    if (text && !lines.some((line) => line.toLowerCase() === text.toLowerCase())) {
      if (products.has(readOwn(text, data).text.toLowerCase())) entries.unshift(entry(text));
      else entries.push(entry(text, `„${text}“ hinzufügen`));
    }
    $("vorschlaege").replaceChildren(...entries);
    $("vorschlaege").hidden = !entries.length;
  }
  function hideSuggestions() {
    $("vorschlaege").hidden = true;
  }
  $("eintrag").addEventListener("input", showSuggestions);
  $("eintrag").addEventListener("focus", showSuggestions);
  $("vorschlaege").addEventListener("mousedown", (event) => event.preventDefault()); // keeps the keyboard open
  $("dazu").addEventListener("focusout", (event) => { if (!$("dazu").contains(event.relatedTarget)) hideSuggestions(); });
  $("dazu").addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      $("eintrag").focus();
      hideSuggestions();
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || $("vorschlaege").hidden) return;
    event.preventDefault();
    const stops = [$("eintrag"), ...$("vorschlaege").querySelectorAll("button")];
    stops[(Math.max(stops.indexOf(document.activeElement), 0) + step + stops.length) % stops.length].focus();
  });

  $("dazu").addEventListener("submit", (event) => {
    event.preventDefault();
    choose(typed());
  });
  function choose(line) {
    $("eintrag").value = "";
    $("eintrag").focus(); // ready for the next one
    hideSuggestions();
    if (line) add(line);
  }
}

function shoppingPage() {
  kitchenTimers();
  const data = JSON.parse($("daten").textContent);
  let list, items, removed;
  // A tick counts up to the amount it was set for: whoever needs more has to buy again, whoever needs less does not.
  // "Some more" without an amount changes nothing. Ticks from before 2026-12-29 hold the amount as text.
  // Own entries are also ticked by the word that was typed in: the product it stands for can change with seite.yml, and a
  // tab that is still open from before such a change knows only the word.
  function done(item, { erledigt } = list) {
    const bought = erledigt[item.kennungen.find((name) => name in erledigt)];
    if (typeof bought !== "object") return bought === item.menge;
    return Object.entries(item.bedarf).every(([unit, amount]) => amount <= bought[unit] * 1.000001);
  }

  function setTick(item, bought) {
    for (const name of item.kennungen) {
      if (bought) list.erledigt[name] = bought;
      else delete list.erledigt[name];
    }
  }

  function removeOwn(key) {
    list.eigene = list.eigene.filter((line) => readOwn(line, data).name !== key);
  }

  // An own entry is changed in its row: edit holds the product (key), its entries (lines) and what is typed so far (value).
  let edit = null;
  function startEdit(key) {
    finishEdit();
    const lines = list.eigene.filter((line) => readOwn(line, data).name === key);
    if (!lines.length) return;
    edit = { key, lines, value: lines.join(", ") };
    show();
    $("aendern").focus();
  }
  function finishEdit() {
    if (!edit) return;
    const { key, lines, value } = edit;
    edit = null;
    const typed = (lines.length > 1 ? value.split(/,\s+/) : [value]).map((line) => line.trim().replace(/\s+/g, " ")).filter(Boolean);
    if (!typed.length) return change(`${lines.join(", ")} entfernt.`, () => removeOwn(key));
    if (typed.join("\n") !== lines.join("\n")) {
      const place = list.eigene.findIndex((line) => readOwn(line, data).name === key);
      removeOwn(key);
      // As when adding: without an amount, twice is no more than once.
      const others = list.eigene.map((line) => line.toLowerCase());
      list.eigene.splice(Math.max(place, 0), 0, ...typed.filter((line) => readOwn(line, data).menge !== null || !others.includes(line.toLowerCase())));
      saveList(list);
      $("meldung").hidden = true; // undoing something older would mix with the change
      $("zuletzt").textContent = "";
    }
    show();
    const changed = document.querySelector(`.aendern[data-produkt="${CSS.escape(readOwn(typed[0], data).name)}"]`);
    changed?.scrollIntoView({ block: "nearest" }); // it can be in another section now
    return changed;
  }
  function editRow() {
    const field = element("input", { id: "aendern", type: "text", value: edit.value, maxLength: 80 * edit.lines.length, autocomplete: "off", enterKeyHint: "done" });
    field.setAttribute("aria-label", "Eintrag ändern");
    field.addEventListener("input", () => { edit.value = field.value; });
    const form = element("form", {}, field, element("button", {}, "OK"));
    const own = edit;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      finishEdit()?.focus({ preventScroll: true });
    });
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      edit = null;
      show();
    });
    // A tap elsewhere keeps the change. A little later, so that the tap still finds its target.
    form.addEventListener("focusout", ({ relatedTarget }) => {
      if (!form.contains(relatedTarget)) setTimeout(() => { if (edit === own && !$("aendern")?.form.contains(document.activeElement)) finishEdit(); }, 250);
    });
    return element("li", { className: "eigen" }, form);
  }

  function itemRow(item) {
    if (edit?.key === item.schluessel) return editRow();
    const box = element("input", { type: "checkbox", checked: done(item) });
    box.addEventListener("change", () => {
      setTick(item, box.checked && item.bedarf);
      tidyTicks();
      saveList(list);
      // Not at once: while somebody is tapping, no other line should move under the finger.
      clearTimeout(hideTicked.timer);
      hideTicked.timer = setTimeout(hideTicked, 1000);
    });
    const text = element("span", {}, element("b", { textContent: item.menge }), ` ${item.name}`);
    if (item.hinweis) text.append(element("small", { textContent: item.hinweis }));
    if (item.eigen) text.append(element("small", { textContent: `Selbst eingetragen: ${item.eigen}` }));
    const row = element("li", {}, element("label", {}, box, text));
    if (item.platz === undefined) return row;
    const remove = element("button", { type: "button", className: "weg", textContent: "×" });
    remove.setAttribute("aria-label", `Eigenen Eintrag entfernen: ${item.eintrag}`);
    remove.addEventListener("click", () => change(`${item.eintrag} entfernt.`, () => removeOwn(item.schluessel)));
    const modify = element("button", { type: "button", className: "weg aendern" });
    modify.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19z"/></svg>';
    modify.dataset.produkt = item.schluessel;
    modify.setAttribute("aria-label", `Eigenen Eintrag ändern: ${item.eintrag}`);
    modify.addEventListener("click", () => startEdit(item.schluessel));
    row.className = "eigen";
    row.append(modify, remove);
    return row;
  }

  function removeButton(slug, title) {
    const button = element("button", { type: "button", className: "entfernen", textContent: "Entfernen" });
    button.setAttribute("aria-label", `${title} entfernen`);
    button.addEventListener("click", () => change(`${title} entfernt.`, () => { delete list.rezepte[slug]; delete list.vorhanden[slug]; }));
    return button;
  }

  function recipeRow(slug) {
    const recipe = data.rezepte[slug];
    // Taken off the site or renamed, or this is an older copy of the page without a connection. Better say so than drop it.
    if (!recipe) {
      return element("li", {},
        element("div", { className: "zeile" }, element("span", { textContent: slug.replaceAll("-", " ") }), removeButton(slug, "Rezept")),
        element("p", { textContent: "Dieses Rezept wurde nicht gefunden. Seine Zutaten fehlen auf der Liste." }));
    }
    const portions = list.rezepte[slug];
    const there = [...new Set(recipe.zutaten.filter((part) => list.vorhanden[slug]?.includes(part.zeile)).map((part) => part.text))];
    const tin = recipe.form && findTin(portions, recipe.form, data.formen);
    const count = tin ? tin.count : portions;
    const base = tin ? 1 : recipe.portionen;
    const portionsAfter = (direction) => nextCount(count, base, direction) * (tin ? (tin.size / recipe.form) ** 2 : 1);
    const set = (next, { target }) => {
      list.rezepte[slug] = next;
      saveList(list);
      show();
      document.querySelector(`#rezepte [aria-label="${target.getAttribute("aria-label")}"]`)?.focus(); // the row is a new one
    };
    const less = element("button", { type: "button", textContent: "−", disabled: nextCount(count, base, -1) >= count });
    const more = element("button", { type: "button", textContent: "+" });
    less.setAttribute("aria-label", `Weniger ${recipe.titel}`);
    more.setAttribute("aria-label", `Mehr ${recipe.titel}`);
    less.addEventListener("click", (event) => set(portionsAfter(-1), event));
    more.addEventListener("click", (event) => set(portionsAfter(1), event));
    return element("li", {},
      element("div", { className: "zeile" }, element("a", { href: `rezepte/${slug}.html`, textContent: recipe.titel }), removeButton(slug, recipe.titel)),
      ...(there.length ? [element("p", { textContent: `Schon da: ${there.join(", ")}` })] : []),
      element("div", { className: "zaehler" }, less,
        element("output", {}, element("b", { textContent: formatAmount(count) }),
          ` ${unitName(tin ? tinName(recipe.einheit, tin.size) : recipe.einheit, count)}`), more));
  }

  // With the switch on, only what is still missing is shown. Nothing is removed from the list.
  function hideTicked() {
    clearTimeout(hideTicked.timer);
    const hide = $("nur-fehlendes").checked;
    for (const row of document.querySelectorAll("#kaufen li, #vorrat li")) row.hidden = hide && Boolean(row.querySelector(":checked"));
    for (const part of [...$("kaufen").children, $("vorrat-teil")]) part.hidden = !part.querySelector("li:not([hidden])");
    $("alles-da").hidden = !hide || !items.length || !items.every((item) => done(item));
  }

  // What has left the list is no longer in the basket when it returns another day. Returns whether anything changed.
  function tidyTicks() {
    if (!Object.keys(list.rezepte).every((slug) => data.rezepte[slug])) return false; // their products are unknown here
    const before = JSON.stringify([list.erledigt, list.quellen]);
    const ticked = items.filter(({ kennungen }) => kennungen.some((name) => name in list.erledigt));
    list.erledigt = Object.fromEntries(ticked.flatMap(({ kennungen }) => kennungen.filter((name) => name in list.erledigt)
      .map((name) => [name, list.erledigt[name]])));
    list.quellen = Object.fromEntries(ticked.map(({ schluessel, quellen }) => [schluessel, quellen]));
    return JSON.stringify([list.erledigt, list.quellen]) !== before;
  }

  function show(maySave = true) {
    items = addUp(list, data);
    if (edit && !items.some((item) => item.schluessel === edit.key && item.platz !== undefined)) edit = null; // removed in another tab
    const typing = document.activeElement?.id === "aendern";
    const slugs = Object.keys(list.rezepte);
    if (tidyTicks() && maySave) saveList(list);
    const buy = items.filter((item) => !item.vorrat);
    const stock = items.filter((item) => item.vorrat);
    $("kaufen").replaceChildren(...[...data.abteilungen, "Sonstiges"].flatMap((section, place) => {
      const rows = buy.filter((item) => item.abteilung === place).map(itemRow);
      return rows.length ? [element("section", {}, element("h3", { textContent: section }), element("ul", { className: "zutaten" }, ...rows))] : [];
    }));
    $("vorrat").replaceChildren(...stock.map(itemRow));
    $("rezepte").replaceChildren(...slugs.map(recipeRow));
    hideTicked();
    $("rezepte-teil").hidden = !slugs.length;
    const empty = !slugs.length && !list.eigene.length;
    $("inhalt").hidden = $("kopieren").hidden = empty; // the way back stays
    $("teilen").hidden = !data.gemeinsam && (empty || !navigator.share);
    $("kopie").hidden = $("kopie-text").hidden = empty;
    $("leer").hidden = !empty;
    if (maySave || empty) askToClear(false);
    if (typing) $("aendern")?.focus();
  }

  function load(maySave) {
    list = loadList();
    show(maySave);
  }

  function change(message, action) {
    const before = structuredClone(list);
    action();
    saveList(list);
    show();
    $("zuletzt").textContent = "";
    removed = { before, after: structuredClone(list) };
    $("meldung").firstElementChild.textContent = message;
    $("meldung").hidden = false;
    clearTimeout(change.timer);
    change.timer = setTimeout(() => { $("meldung").hidden = true; }, 8000);
  }

  // Brings back only what was removed: ticks, portions and entries changed since then, also in another tab, stay.
  function undo({ before, after }) {
    for (const part of ["rezepte", "vorhanden", "erledigt"]) {
      const back = Object.entries(before[part]).filter(([key]) => !(key in after[part]) || key in list[part]);
      list[part] = { ...Object.fromEntries(back), ...list[part] };
    }
    const left = [...after.eigene];
    before.eigene.forEach((line, place) => {
      const index = left.indexOf(line);
      if (index < 0) list.eigene.splice(place, 0, line);
      else left.splice(index, 1);
    });
  }

  try { $("nur-fehlendes").checked = localStorage.getItem("nur-fehlendes") === "ja"; } catch { /* storage blocked */ }
  $("nur-fehlendes").addEventListener("change", ({ target }) => {
    try { localStorage.setItem("nur-fehlendes", target.checked ? "ja" : "nein"); } catch { /* storage blocked */ }
    hideTicked();
  });

  entryField(data, addOwn);
  function addOwn(line) {
    const part = readOwn(line, data);
    const before = items.find((item) => item.schluessel === part.name);
    // Bought and typed in again: it is missing again, so the old entry no longer counts.
    if (before && done(before)) {
      removeOwn(part.name);
      setTick(before, null);
    }
    // Without an amount, twice is no more than once.
    if (part.menge !== null || !list.eigene.some((other) => other.toLowerCase() === line.toLowerCase())) list.eigene.unshift(line);
    saveList(list);
    $("meldung").hidden = true; // undoing something older would take the new entry away
    show();
    const { abteilung } = items.find((item) => item.schluessel === part.name);
    $("zuletzt").textContent = `Eingetragen unter „${data.abteilungen[abteilung] ?? "Sonstiges"}“: ${`${part.vorn} ${asNoun(line.slice(part.vorn.length).trim())}`.trim()}`;
  }
  $("rueckgaengig").addEventListener("click", () => {
    undo(removed);
    saveList(list);
    $("meldung").hidden = true;
    show();
  });
  function askToClear(ask) {
    $("leeren").hidden = ask;
    $("leeren-frage").hidden = !ask;
  }
  $("leeren").addEventListener("click", () => {
    askToClear(true);
    askToClear.since = Date.now();
    $("leeren-frage").scrollIntoView({ block: "center" });
    $("behalten").focus({ preventScroll: true });
  });
  $("behalten").addEventListener("click", () => {
    askToClear(false);
    $("leeren").focus({ preventScroll: true });
  });
  $("wirklich-leeren").addEventListener("click", () => {
    if (Date.now() - askToClear.since < 500) return; // a double tap is no answer
    askToClear(false);
    change("Liste geleert.", () => { list = emptyList(); });
  });

  function listText() {
    const lines = (stock) => items.filter((item) => item.vorrat === stock && !done(item))
      .map((item) => `- ${item.menge} ${item.name}`.replace("  ", " ") + (item.hinweis ? ` (${item.hinweis})` : ""));
    const stock = lines(true);
    if (loadShared()?.id) return ["Einkaufsliste", ...lines(false), ...(stock.length ? ["", "Vorrat prüfen", ...stock] : [])].join("\n"); // the others have it
    const link = listLink(list, items.filter((item) => done(item)).map((item) => item.schluessel));
    return ["Einkaufsliste", ...lines(false), ...(stock.length ? ["", "Vorrat prüfen", ...stock] : []), "", "Zum Abhaken öffnen:", link].join("\n");
  }
  async function copy() {
    let result = "Kopiert";
    try { await navigator.clipboard.writeText(listText()); } catch { result = "Geht gerade nicht"; }
    $("kopieren").textContent = result;
    clearTimeout(copy.timer);
    copy.timer = setTimeout(() => { $("kopieren").textContent = "Kopieren"; }, 3000);
  }
  $("kopieren").addEventListener("click", copy);
  // Which apps are offered is up to the phone. Without any, the text is copied.
  async function send(text, copyText) {
    if (!navigator.share) return copyText();
    try { await navigator.share({ text }); } catch (error) { if (error.name !== "AbortError") await copyText(); }
  }
  $("teilen").addEventListener("click", () => {
    if (!data.gemeinsam) return send(listText(), copy);
    showSharing();
    $("teilen-fenster").showModal();
  });

  // The window behind "Teilen", and the line about the shared list at the top.
  function showSharing(ask = false) {
    const shared = loadShared();
    const together = Boolean(shared?.id);
    $("gemeinsam-stand").hidden = !shared;
    $("gemeinsam-ok").hidden = !shared?.beendet;
    $("gemeinsam-text").textContent = shared?.beendet ? "Die Verbindung wurde beendet. Deine Liste bleibt, wie sie ist."
      : live.late ? "Verbunden, aber gerade ohne Internet. Deine Änderungen kommen später an."
        : shared?.zugesagt ? "Verbunden: Ihr habt dieselbe Liste." : "Einladung offen: Es hat noch niemand zugesagt.";
    $("leeren-text").textContent = together ? "Wirklich alles löschen? Die Liste wird für alle leer, die verbunden sind." : "Wirklich alles von der Liste löschen?";
    $("teilen-wahl").hidden = together;
    $("teilen-laeuft").hidden = !together || ask;
    $("teilen-ende").hidden = !together || !ask;
    $("teilen-zu").hidden = ask;
    $("teilen-hinweis").textContent = "";
    $("einladen").textContent = "Einladung schicken";
    $("einladen-text").textContent = shared?.zugesagt ? "Eure Listen sind verbunden. Mit derselben Einladung können noch mehr Leute dazukommen."
      : "Schick der anderen Person eine Einladung. Sobald sie zusagt, sind eure Listen verbunden.";
  }
  // While the server is asked, the button waits. Without a connection nothing changes.
  async function online(button, action, note) {
    button.disabled = true;
    note.textContent = "";
    let done = true;
    try { await action(); } catch { done = false; }
    button.disabled = false;
    if (!done) note.textContent = "Das hat nicht geklappt. Bitte mit Internetverbindung noch einmal versuchen.";
    return done;
  }
  $("gemeinsam-start").addEventListener("click", async ({ currentTarget }) => {
    if (await online(currentTarget, () => startSharing(data.gemeinsam), $("teilen-hinweis"))) {
      showSharing();
      $("einladen").focus();
    }
  });
  $("einladen").addEventListener("click", () => {
    const link = `${location.origin}${location.pathname}#gemeinsam=${loadShared().id}`;
    const text = `Wollen wir unsere Einkaufslisten verbinden? Dann haben wir beide dieselbe:\n${link}`;
    send(text, async () => {
      let result = "Link kopiert";
      try { await navigator.clipboard.writeText(text); } catch { result = "Geht gerade nicht"; }
      $("einladen").textContent = result;
    });
  });
  $("kopie").addEventListener("click", () => send(listText(), async () => { $("teilen-fenster").close(); await copy(); }));
  $("beenden").addEventListener("click", () => { showSharing(true); $("doch-nicht").focus(); });
  $("doch-nicht").addEventListener("click", () => showSharing());
  $("wirklich-beenden").addEventListener("click", async ({ currentTarget }) => {
    if (!await online(currentTarget, endSharing, $("teilen-hinweis"))) return;
    $("teilen-fenster").close();
    showSharing();
  });
  $("teilen-zu").addEventListener("click", () => $("teilen-fenster").close());
  $("teilen-fenster").addEventListener("click", ({ target }) => { if (target === $("teilen-fenster")) target.close(); }); // beside it
  $("gemeinsam-ok").addEventListener("click", () => { saveShared(null); showSharing(); });

  // Somebody was invited to a shared list. Nothing is asked of the server before they agree.
  const invitation = () => (data.gemeinsam && location.hash.match(/^#gemeinsam=(\w{22})$/)?.[1]) || null;
  function showInvitation() {
    let id = invitation();
    const shared = loadShared();
    if (id && shared?.id === id) { // already joined, or one's own link
      history.replaceState(history.state, "", location.pathname);
      id = null;
    }
    $("einladung").hidden = !id;
    if (!id) return;
    const full = Object.keys(list.rezepte).length + list.eigene.length > 0;
    $("einladung-text").textContent = shared?.id
      ? "Deine Liste ist schon verbunden. Beende diese Verbindung zuerst unter „Teilen“ und öffne die Einladung dann noch einmal."
      : `Dann habt ihr nur noch eine Liste: Was du einträgst oder abhakst, sehen auch die anderen, und umgekehrt.${full ? " Was schon auf deiner steht, bleibt darauf." : ""}`;
    $("mitmachen").hidden = $("einladung-ort").hidden = Boolean(shared?.id);
    $("nicht-mitmachen").textContent = shared?.id ? "OK" : "Nein danke";
    $("einladung-hinweis").textContent = "";
  }
  function closeInvitation() {
    history.replaceState(history.state, "", location.pathname);
    showInvitation();
  }
  // Both lists become one. Whatever is still missing on one of them is missing, even if the other has it in the basket.
  function merge(theirs) {
    const mine = structuredClone(list);
    const before = [[mine, addUp(mine, data)], [theirs, addUp(theirs, data)]];
    const count = (line, { eigene }) => eigene.filter((other) => other.toLowerCase() === line.toLowerCase()).length;
    list = structuredClone(theirs);
    for (const [slug, portions] of Object.entries(mine.rezepte)) {
      if (!(slug in theirs.rezepte) && mine.vorhanden[slug]) list.vorhanden[slug] = mine.vorhanden[slug];
      list.rezepte[slug] = Math.max(portions, theirs.rezepte[slug] || 0);
    }
    list.eigene.push(...mine.eigene.filter((line) => !count(line, theirs)));
    list.erledigt = { ...mine.erledigt, ...theirs.erledigt };
    for (const item of addUp(list, data)) {
      const missing = before.some(([one, all]) => all.some((other) => other.schluessel === item.schluessel && !done(other, one)));
      if (missing) setTick(item, null);
    }
    saveList(list);
    $("meldung").hidden = true; // undoing something older would mix with the new list
    show();
  }
  $("mitmachen").addEventListener("click", async ({ currentTarget }) => {
    let found;
    if (!await online(currentTarget, async () => { found = await joinSharing(data.gemeinsam, invitation(), merge); }, $("einladung-hinweis"))) return;
    if (found) {
      closeInvitation();
      return showSharing();
    }
    $("einladung-text").textContent = "Diese Einladung gilt nicht mehr. Lass dir bitte eine neue schicken.";
    $("mitmachen").hidden = $("einladung-ort").hidden = true;
    $("nicht-mitmachen").textContent = "OK";
  });
  $("nicht-mitmachen").addEventListener("click", closeInvitation);
  window.addEventListener("hashchange", showInvitation);

  // Something was changed on another phone or in another tab. While somebody is typing or has a finger on the screen,
  // no row is replaced, but the list is already the new one, so that saving does not take anything back.
  let touching = false;
  for (const type of ["pointerdown", "pointerup", "pointercancel"]) window.addEventListener(type, () => { touching = type === "pointerdown"; }, true);
  function follow() {
    clearTimeout(follow.timer);
    if (touching || document.activeElement?.id === "aendern") {
      list = loadList();
      items = addUp(list, data);
      follow.timer = setTimeout(follow, 300);
    } else load(false);
  }

  // A list from somebody else is added to the one here, but only when asked to. Doing it twice changes nothing.
  function addSent({ list: sent, done: ticked }) {
    const bought = addUp(sent, data).filter((item) => ticked.includes(item.schluessel));
    for (const slug of Object.keys(sent.rezepte)) delete list.vorhanden[slug];
    Object.assign(list.rezepte, sent.rezepte);
    Object.assign(list.vorhanden, sent.vorhanden);
    const known = list.eigene.map((line) => line.toLowerCase());
    list.eigene.push(...sent.eigene.filter((line) => !known.includes(line.toLowerCase())));
    for (const { kennungen, bedarf } of bought) for (const name of kennungen) list.erledigt[name] ??= bedarf;
  }
  function showSent() {
    const sent = sentList();
    $("geschickt").hidden = sent === null;
    if (sent === null) return;
    const count = (number, one, many) => (number ? [`${number} ${number === 1 ? one : many}`] : []);
    const full = Object.keys(list.rezepte).length + list.eigene.length > 0;
    $("geschickt").querySelector("p").textContent = sent
      ? `Darauf: ${[...count(Object.keys(sent.list.rezepte).length, "Rezept", "Rezepte"), ...count(sent.list.eigene.length, "eigener Eintrag", "eigene Einträge")].join(" und ")}.${full ? " Sie kommt zu deiner Liste dazu." : ""}`
      : "Der Link ist unvollständig. Lass ihn dir bitte noch einmal schicken.";
    $("uebernehmen").hidden = !sent;
    $("ablehnen").textContent = sent ? "Nein danke" : "OK";
  }
  function closeSent() {
    history.replaceState(history.state, "", location.pathname);
    showSent();
  }
  $("uebernehmen").addEventListener("click", () => {
    addSent(sentList());
    saveList(list);
    $("meldung").hidden = true; // undoing something older would mix with the new list
    show();
    closeSent();
  });
  $("ablehnen").addEventListener("click", closeSent);
  window.addEventListener("hashchange", showSent);

  load();
  showSent();
  followShared(() => {
    follow();
    if ($("teilen-ende").hidden) showSharing();
    else if (!loadShared()?.id) { $("teilen-fenster").close(); showSharing(); }
  });
  showSharing();
  showInvitation();
  // Two tabs that both save what they see of each other would never stop.
  onListChange((event) => {
    if (event.type === "storage") follow();
    else load();
    showSent();
    showSharing();
    showInvitation();
  });
}

// What somebody has at home, as typed in. Stays until it is removed.
function loadHome() {
  try {
    const lines = JSON.parse(localStorage.getItem("zuhause"));
    if (Array.isArray(lines)) return lines.filter((line) => typeof line === "string");
  } catch { /* storage blocked or unreadable */ }
  return null;
}

// Finds recipes for what is there. People type in only a few things, so whatever a recipe needs besides
// is named for them to check, and never rules it out.
function homePage() {
  kitchenTimers();
  const data = JSON.parse($("daten").textContent);
  const few = 10;
  const tabs = [...document.querySelectorAll(".reiter button")];
  let lines = loadHome() ?? [];
  // Kept for coming back from a recipe.
  let { kategorie: category = "", alle: all = false } = history.state || {};

  const known = new Map(Object.entries(data.namen).map(([spelling, names]) => [plain(spelling), names]));
  const saysNothing = new Set(data.nebensache.map(plain));
  // Several things typed in at once: "Möhren, Lauch und Eier" or "Butter Milch Eier".
  function split(line) {
    return line.split(/\s*(?:[;+&]|,(?!\d)|\s(?:und|oder)\s)\s*/i).filter(Boolean).flatMap((part) => {
      const single = part.split(" ");
      return !known.has(plain(part)) && single.every((word) => known.has(plain(word))) ? single : [part];
    });
  }
  // The product somebody means: "Rest Sahne" is Schlagsahne. Of "rote Zwiebeln" we only know the Zwiebeln, so they
  // fit only where a recipe asks for just that (genau): "weiße Bohnen" are no "grüne Bohnen".
  function recognise(line) {
    const { text } = readOwn(line, data);
    const product = (typed, genau = false) => {
      const [name, mehrzahl] = known.get(plain(typed)) ?? [typed, typed];
      return { line, name, mehrzahl, genau };
    };
    if (known.has(plain(text))) return product(text);
    const all = text.replace(/\([^)]*\)/g, " ").replace(/^(?:TK|H|Bio)-/i, "").trim().split(/\s+/);
    const rest = all.filter((word) => !saysNothing.has(plain(word)));
    const short = rest.join(" ") || text;
    if (known.has(plain(short)) || rest.some((word) => /^getrocknet/i.test(word))) return product(short);
    for (let length = rest.length - 1; length > 0; length -= 1) {
      for (let start = 0; start + length <= rest.length; start += 1) {
        const part = rest.slice(start, start + length).join(" ");
        if (known.has(plain(part))) return product(part, true);
      }
    }
    return product(short);
  }

  // Whether a product can be used where a recipe asks for the ingredient with this name.
  const words = (text) => ` ${text.toLowerCase()} `;
  function fits(product, name) {
    if (product.name.toLowerCase() === name.toLowerCase()) return true;
    if (product.genau) return false;
    if (data.passtAuch[product.name.toLowerCase()]?.includes(name)) return true;
    if (/^(getrocknet|kandiert)/i.test(name)) return false; // dried tomatoes are something else
    return [product.name, product.mehrzahl].some((form) => words(name).includes(words(form))); // Bohnen: "grüne Bohnen"
  }
  // "Margarine (oder Butter)" is also there for those who have butter.
  const usedBy = (product, item) => [item.name, ...(item.hinweis.match(/\boder ([^,]+)/)?.slice(1) ?? [])].some((name) => fits(product, name));
  // "Mehl für die Form" is no reason to bake a bread without other flour.
  const forTin = (item) => item.menge === null && /^für d/.test(item.hinweis) && everyday(item.name);
  const recipes = Object.entries(data.rezepte).map(([slug, recipe]) => ({ slug, ...recipe }));
  const useful = (product) => !data.grundzutaten.includes(product.name) && recipes.some(({ zutaten }) => zutaten.some((item) => usedBy(product, item)));
  const everyday = (name) => data.alltaeglich.includes(name) || data.grundzutaten.includes(name);

  function find(products) {
    return recipes.filter((recipe) => !onlyVegetarian() || recipe.vegetarisch).map((recipe) => {
      const found = products.filter((product) => recipe.zutaten.some((item) => !forTin(item) && usedBy(product, item)));
      const there = recipe.zutaten.map((item) => found.some((product) => usedBy(product, item)));
      const names = recipe.zutaten.filter((item, index) => !there[index] && !item.wunsch && !data.grundzutaten.includes(item.name));
      const missing = [...new Map(names.map((item) => [item.name, item])).values()];
      const main = found.filter(({ name }) => !everyday(name)).length;
      const special = missing.filter(({ name }) => !everyday(name));
      const common = missing.filter(({ name }) => everyday(name));
      return {
        recipe, there, main, count: found.length, missing: [...special, ...common],
        // One more thing used up is worth buying up to four others. Flour or eggs are often there anyway.
        effort: special.length + common.length / 2 - 4 * main - (found.length - main),
      };
    }).filter(({ count }) => count)
      .sort((a, b) => (b.main > 0) - (a.main > 0) || a.effort - b.effort || b.count - a.count || a.recipe.zeit - b.recipe.zeit);
  }

  function card({ recipe, there, missing }) {
    const used = recipe.zutaten.filter((item, index) => there[index]).map(({ zeile }) => zeile.replace(/ #\d+$|\s*\([^)]*\)/g, "").replace(/^(\d+)-(?=\d)/, "$1–"));
    const row = (title, text) => element("span", {}, element("b", { textContent: title }), ` ${text}`);
    // The recipe opens with these ingredients ticked, so that only the others go on the shopping list.
    const marks = there.flatMap((is, index) => (is ? [index] : [])).join(",");
    const box = element("li", { className: "karte" }, element("a", { href: `rezepte/${recipe.slug}.html?da=${marks}` },
      element("strong", { textContent: recipe.titel }),
      element("span", { className: "text" },
        element("span", { textContent: recipe.text }),
        row("Verwendet:", used.join(", ")),
        missing.length ? row("Dazu noch:", missing.map(({ text }) => text).join(", ")) : row("Dazu noch:", "nur Grundzutaten wie Salz und Öl"))));
    box.style.setProperty("--k", recipe.farbe);
    return box;
  }

  function show() {
    const products = lines.map(recognise);
    $("da").replaceChildren(...products.map(({ line }) => {
      const button = element("button", { type: "button" }, line, element("span", { textContent: "×" }));
      button.setAttribute("aria-label", `${line} entfernen`);
      button.addEventListener("click", () => {
        save(lines.filter((other) => other !== line));
        $("eintrag").focus({ preventScroll: true });
      });
      return element("li", {}, button);
    }));
    const everywhere = find(products);
    // Only categories that lead somewhere, and the chosen one.
    if (!everywhere.length) category = "";
    for (const tab of tabs) {
      const name = tab.dataset.kategorie;
      tab.hidden = name !== "" && name !== category && !everywhere.some(({ recipe }) => recipe.kategorie === name);
      tab.setAttribute("aria-pressed", name === category);
    }
    document.querySelector(".reiter").hidden = !everywhere.length;
    const results = everywhere.filter(({ recipe }) => !category || recipe.kategorie === category);
    // Flour or eggs alone say little: such recipes wait behind the button if there are better ones.
    const good = results.filter(({ main }) => main).length || results.length;
    const shown = all ? results.length : Math.min(good, few);
    $("treffer").replaceChildren(...results.slice(0, shown).map(card));
    $("mehr").hidden = shown === results.length;
    $("mehr").textContent = `${results.length - shown} weitere zeigen`;
    const without = products.filter((product) => !everywhere.some(({ recipe }) => recipe.zutaten.some((item) => usedBy(product, item))));
    $("ohne").textContent = without.length ? `Noch kein ${onlyVegetarian() ? "vegetarisches " : ""}Rezept mit: ${without.map(({ line }) => line).join(", ")}` : "";
    $("nichts").hidden = !everywhere.length || results.length > 0;
    history.replaceState({ ...history.state, kategorie: category, alle: all }, "");
    $("leeren").hidden = lines.length < 2;
    $("vegetarisch").checked = onlyVegetarian();
  }

  function save(next) {
    lines = next;
    all = false;
    try { localStorage.setItem("zuhause", JSON.stringify(lines)); } catch { /* storage blocked: only for this page */ }
    show();
  }

  entryField(data, (typed) => save(split(typed).reduce((list, line) => {
    const { name } = recognise(line);
    return [...list.filter((other) => recognise(other).name !== name), line];
  }, lines)), useful);
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      category = tab.dataset.kategorie;
      all = false;
      show();
    });
  }
  $("leeren").addEventListener("click", () => save([]));
  $("mehr").addEventListener("click", () => {
    const next = $("treffer").children.length;
    all = true;
    show();
    $("treffer").children[next].querySelector("a").focus({ preventScroll: true });
  });
  $("vegetarisch").addEventListener("change", () => {
    setOnlyVegetarian($("vegetarisch").checked);
    show();
  });
  show();
  onListChange(() => {
    lines = loadHome() ?? lines;
    show();
    const count = Object.keys(loadList().rezepte).length;
    $("zur-liste").textContent = count ? `Einkaufsliste (${count})` : "Einkaufsliste";
  });
}

// Last, so that every constant above is ready.
showThanks();
if (document.body.classList.contains("start")) startPage();
else if (document.body.classList.contains("einkaufsliste")) shoppingPage();
else if (document.body.classList.contains("zuhause")) homePage();
else recipePage();
// What could not be sent before, for example a recipe that was added without a connection.
sendChanges();
window.addEventListener("online", sendChanges);
