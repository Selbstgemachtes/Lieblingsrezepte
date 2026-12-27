#!/usr/bin/env python3
"""Turn rezepte/*.md into a static site in _site/."""
import hashlib
import html
import json
import re
import shutil
import sys
import unicodedata
from pathlib import Path
from string import Template
from urllib.parse import quote

import yaml

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "_site"
QUICK_MINUTES = 30
REQUIRED = ("titel", "kategorie", "zeit", "aufwand", "portionen")
EFFORT = ("einfach", "mittel", "aufwendig")
NUMBER = r"\d+\s*/\s*\d+|\d+(?:[.,]\d+)?"
AMOUNT = re.compile(rf"^({NUMBER})(?:\s*[-–]\s*({NUMBER}))?\s+(.+)$")

# Units as they may be written, with the form they are added up in and the factor to get there.
UNITS = {"g": ("g", 1), "kg": ("g", 1000), "ml": ("ml", 1), "cl": ("ml", 10), "l": ("ml", 1000), "Pck.": ("Päckchen", 1)}
# Singular and plural of the other units.
UNIT_FORMS = {
    "EL": "EL", "TL": "TL", "Prise": "Prisen", "Bund": "Bund", "Dose": "Dosen", "Glas": "Gläser",
    "Päckchen": "Päckchen", "Stück": "Stück", "Scheibe": "Scheiben", "Zweig": "Zweige", "Stiel": "Stiele",
    "Stange": "Stangen", "Würfel": "Würfel", "Becher": "Becher", "Tasse": "Tassen", "Blatt": "Blätter",
}
for one, many in UNIT_FORMS.items():
    UNITS[one] = UNITS[many] = (one, 1)
UNIT = re.compile(rf"^({'|'.join(sorted(map(re.escape, UNITS), key=len, reverse=True))})\s+")


class RecipeError(Exception):
    pass


def inline(text):
    """Escape text, then allow **bold**."""
    text = html.escape(text)
    return re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)


def to_number(text):
    if "/" in text:
        top, bottom = (int(part) for part in text.split("/"))
        if bottom == 0:
            raise RecipeError(f"ungültige Menge: {text}")
        return top / bottom
    return float(text.replace(",", "."))


def ingredient(text):
    """Mark leading amounts so the page can rescale them."""
    match = AMOUNT.match(text)
    if not match:
        return f"<span>{inline(text)}</span>"
    low, high, rest = match.groups()
    amounts = "–".join(
        f'<b data-menge="{to_number(n):g}">{html.escape(n)}</b>' for n in (low, high) if n
    )
    return f"<span>{amounts} {inline(rest)}</span>"


def search_text(parts):
    """Match ä typed as ä, ae or a."""
    text = unicodedata.normalize("NFC", " ".join(parts)).lower().replace("ß", "ss")
    long_form = text.translate(str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue"}))
    plain = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return " ".join(dict.fromkeys((text, long_form, plain)))


def duration(minutes):
    hours, rest = divmod(minutes, 60)
    if not hours:
        return f"{rest} Min."
    return f"{hours} Std. {rest} Min." if rest else f"{hours} Std."


def complete_tags(recipe, allowed):
    """Check the written tags and add those that follow from the recipe."""
    tags = [str(tag) for tag in recipe.get("tags") or []]
    for tag in ("schnell", "neu"):
        if tag in tags:
            raise RecipeError(f"'{tag}' wird automatisch vergeben, bitte weglassen")
    unknown = [tag for tag in tags if tag not in allowed]
    if unknown:
        raise RecipeError(f"unbekannte Tags: {', '.join(unknown)} (erlaubt: {', '.join(allowed)})")
    if "vegan" in tags:
        tags.append("vegetarisch")
    quick = recipe["zeit"] <= QUICK_MINUTES and not recipe.get("wartezeit")
    automatic = (["schnell"] if quick else []) + ([] if recipe.get("gekocht") else ["neu"])
    return [tag for tag in allowed if tag in tags] + automatic


def parse(path, categories, allowed_tags):
    match = re.match(r"^---\n(.*?)\n---\n(.*)$", path.read_text(encoding="utf-8"), re.S)
    if not match:
        raise RecipeError("Kopfbereich zwischen zwei Zeilen '---' fehlt")
    recipe = yaml.safe_load(match.group(1)) or {}
    missing = [key for key in REQUIRED if not recipe.get(key)]
    if missing:
        raise RecipeError("fehlende Angaben: " + ", ".join(missing))
    if recipe["kategorie"] not in categories:
        raise RecipeError(
            f"unbekannte Kategorie '{recipe['kategorie']}' (erlaubt: {', '.join(categories)})"
        )
    for key in ("zeit", "portionen"):
        if type(recipe[key]) is not int or recipe[key] < 1:
            raise RecipeError(f"'{key}' muss eine ganze Zahl sein")
    if recipe["aufwand"] not in EFFORT:
        raise RecipeError(f"unbekannter Aufwand '{recipe['aufwand']}' (erlaubt: {', '.join(EFFORT)})")
    if "entwurf" in recipe:
        raise RecipeError("'entwurf' gibt es nicht mehr: Rezept fertigstellen und die Zeile löschen")
    if "quelle" in recipe:
        raise RecipeError("'quelle' wird nicht veröffentlicht, bitte die Zeile löschen")
    if not isinstance(recipe.get("gekocht", False), bool):
        raise RecipeError("'gekocht' muss true oder false sein")
    if not isinstance(recipe.get("tags") or [], list):
        raise RecipeError("'tags' muss eine Liste sein, z. B. [vegan, Grillen]")
    if recipe.get("bild") and not (ROOT / "rezepte/bilder" / recipe["bild"]).is_file():
        raise RecipeError(f"Bild rezepte/bilder/{recipe['bild']} nicht gefunden")

    intro, *sections = re.split(r"^## +", match.group(2), flags=re.M)
    recipe.update(slug=path.stem, intro=intro.strip(), Zutaten=[], Zubereitung=[], Tipps=[])
    recipe["tags"] = complete_tags(recipe, allowed_tags)
    for section in sections:
        name, *lines = section.splitlines()
        name = name.strip()
        if name not in ("Zutaten", "Zubereitung", "Tipps"):
            raise RecipeError(f"unbekannter Abschnitt '## {name}'")
        for line in filter(None, map(str.strip, lines)):
            heading = re.match(r"^### +(.+)$", line)
            item = re.match(r"^(?:[-*]|\d+[.)]) +(.+)$", line)
            if heading and name == "Zutaten":
                recipe[name].append(("group", heading.group(1)))
            elif item:
                recipe[name].append(("item", item.group(1)))
            elif recipe[name] and recipe[name][-1][0] == "item":
                recipe[name][-1] = ("item", recipe[name][-1][1] + " " + line)
            else:
                raise RecipeError(f"Zeile nicht verstanden: '{line}'")
    for name in ("Zutaten", "Zubereitung"):
        if not any(kind == "item" for kind, _ in recipe[name]):
            raise RecipeError(f"Abschnitt '## {name}' fehlt oder ist leer")
    return recipe


def picture(recipe, base):
    if not recipe.get("bild"):
        return ""
    src = html.escape(f"{base}bilder/{recipe['bild']}")
    return f'<img class="foto" src="{src}" alt="" loading="lazy">'


def main_ingredients(recipe, limit=4):
    """Names of the first ingredients, without amounts, units and basics."""
    names = []
    for kind, text in recipe["Zutaten"]:
        if kind != "item":
            continue
        match = AMOUNT.match(text)
        name = UNIT.sub("", match.group(3)) if match else text
        name = re.split(r"\s*\(|,|\s+(?:zum|zur|für)\s", name)[0].strip()
        if name and not re.match(r"(?:Salz|Pfeffer|Wasser)\b", name) and name not in names:
            names.append(name)
    return ", ".join(names[:limit])


def shopping_item(text, optional, names):
    """Split an ingredient into the parts the shopping list needs to add it up."""
    amount, unit = None, ""
    match = AMOUNT.match(text)
    if match:
        low, high, text = match.groups()
        amount = to_number(high or low)  # of "2-3 Eier" buy 3
        found = UNIT.match(text)
        if found:
            unit, factor = UNITS[found.group(1)]
            amount *= factor
            text = text[found.end():]
    notes = [note for part in re.findall(r"\(([^)]*)\)", text) for note in part.split(", ")]
    name, *rest = re.sub(r"\s*\([^)]*\)", "", text).split(", ")
    name, purpose = re.match(r"(.+?)(?:\s+((?:zum|zur|für)\s.+))?$", name).groups()
    notes += rest + ([purpose] if purpose else [])
    if "nach Wunsch" in notes:
        optional = True
        notes.remove("nach Wunsch")
    same = names["gleich"].get(name, name)
    one = names["einzahl"].get(same, same)
    return {
        "name": one, "mehrzahl": names["mehrzahl"].get(one, one), "text": name, "menge": amount, "einheit": unit,
        "hinweis": ", ".join(notes), "wunsch": optional,
    }


def ingredient_names(site):
    """The spellings from seite.yml that make equal ingredients comparable."""
    settings = site.get("einkaufsliste") or {}
    plurals = settings.get("mehrzahl") or {}
    return {
        "mehrzahl": plurals,
        "einzahl": {many: one for one, many in plurals.items()},
        "gleich": settings.get("gleich") or {},
    }


def count_ingredients(recipe, site):
    """How many different ingredients a recipe needs, without basics and optional ones."""
    names, basics = ingredient_names(site), site.get("grundzutaten") or []
    found, optional = set(), False
    for kind, text in recipe["Zutaten"]:
        if kind == "group":
            optional = "nach Wunsch" in text
            continue
        item = shopping_item(text, optional, names)
        if not item["wunsch"] and item["name"] not in basics:
            found.add(item["name"])
    return len(found)


def is_left_over(uses, pack):
    """Tell whether a recipe leaves part of a pack: a number is g or ml, a word is the unit it is bought in."""
    if any(not use["menge"] for use in uses):
        return False  # without an amount nobody knows
    total = sum(use["menge"] for use in uses)
    units = {use["einheit"] or "Stück" for use in uses}
    if units <= {"g", "ml"}:
        return not isinstance(pack, (int, float)) or total % pack != 0
    if units <= {"Bund", "Stück", "Dose", "Becher", "Glas", "Päckchen"}:
        return total % 1 != 0
    return True  # some stems, leaves or spoons of a pack


def find_leftovers(recipes, site):
    """For each recipe, what it leaves over and which other recipes use that, the one that needs most first."""
    settings, names = site.get("reste") or {}, ingredient_names(site)
    packs, counterparts = settings.get("packung") or {}, settings.get("bleibt") or {}
    uses = {}
    for recipe in recipes:
        found = uses[recipe["slug"]] = {}
        for kind, text in recipe["Zutaten"]:
            if kind == "item":
                item = shopping_item(text, False, names)
                found.setdefault(item["name"], []).append(item)
    result = {}
    for recipe in recipes:
        found = uses[recipe["slug"]]
        rest = [counterparts[name] for name in found if name in counterparts and counterparts[name] not in found]
        rest += [name for name in found if name in packs and is_left_over(found[name], packs[name])]
        result[recipe["slug"]] = pairs = []
        for name in rest:
            others = [other for other in recipes if other is not recipe and name in uses[other["slug"]]]
            others.sort(key=lambda other: -sum(use["menge"] or 0 for use in uses[other["slug"]][name]))
            if others:
                pairs.append((name, others))
    return result


def shopping_data(recipes, site):
    """Everything the shopping list page needs, as JSON for a script element."""
    names = ingredient_names(site)
    data = {}
    for recipe in recipes:
        items, optional = [], False
        for kind, text in recipe["Zutaten"]:
            if kind == "group":
                optional = "nach Wunsch" in text
                continue
            item = shopping_item(text, optional, names)
            if item["name"] == "Wasser":
                continue
            if item["menge"] and not item["einheit"] and item["name"] not in names["mehrzahl"]:
                print(f"Hinweis: {recipe['slug']}: Mehrzahl von '{item['name']}' fehlt in seite.yml")
            items.append(item)
        data[recipe["slug"]] = {
            "titel": recipe["titel"], "portionen": recipe["portionen"],
            "einheit": str(recipe.get("einheit", "Portionen")), "zutaten": items,
        }
    text = json.dumps({"einheiten": UNIT_FORMS, "rezepte": data}, ensure_ascii=False)
    return text.replace("<", "\\u003c")


def ingredients_html(recipe):
    parts, is_open = [], False
    for kind, text in recipe["Zutaten"]:
        if kind == "group":
            parts.append(("</ul>" if is_open else "") + f"<h3>{inline(text)}</h3>")
            is_open = False
            continue
        if not is_open:
            parts.append('<ul class="zutaten">')
            is_open = True
        parts.append(f'<li><label><input type="checkbox">{ingredient(text)}</label></li>')
    return "\n".join(parts) + "</ul>"


def card(recipe, colour, site):
    ingredients = [text for kind, text in recipe["Zutaten"] if kind == "item"]
    words = [recipe["titel"], recipe["kategorie"], recipe["intro"], *recipe["tags"], *ingredients]
    badge = "" if recipe.get("gekocht") else '<em class="neu">Neu</em>'
    wait = f" + {recipe['wartezeit']}" if recipe.get("wartezeit") else ""
    note = (
        f"{duration(recipe['zeit'])}{wait} · {recipe['aufwand']} · "
        f"{recipe['portionen']}\u00a0{recipe.get('einheit', 'Portionen')}"
    )
    count = count_ingredients(recipe, site)
    return (
        f'<li class="karte" style="--k:{colour}" data-kategorie="{html.escape(recipe["kategorie"])}" '
        f'data-zeit="{recipe["zeit"]}" data-aufwand="{EFFORT.index(recipe["aufwand"])}" data-zutaten="{count}" '
        f'data-suche="{html.escape(search_text(words))}"><a href="rezepte/{recipe["slug"]}.html">'
        f'<strong>{html.escape(recipe["titel"])}</strong>{picture(recipe, "")}<span class="text">'
        f'<span>{html.escape(note)}<span class="zutatenzahl" hidden> · {count}&nbsp;Zutaten</span></span>'
        f"<span>{html.escape(main_ingredients(recipe))}</span>{badge}</span></a></li>"
    )


def leftovers_html(leftovers):
    lines = []
    for name, others in leftovers:
        links = ", ".join(f'<a href="{other["slug"]}.html">{html.escape(other["titel"])}</a>' for other in others)
        lines.append(f"<p>{html.escape(name)} übrig? Passt in: {links}</p>")
    return f'<section class="tipps"><h2>Reste</h2>{"".join(lines)}</section>' if lines else ""


def recipe_page(template, recipe, leftovers, colour, site, version):
    tags = "".join(
        f'<a href="../index.html?q={html.escape(tag)}">{html.escape(tag)}</a>' for tag in recipe["tags"]
    )
    tips = "".join(f"<p>{inline(text)}</p>" for _, text in recipe["Tipps"])
    wait = f"<li>+ {html.escape(str(recipe['wartezeit']))}</li>" if recipe.get("wartezeit") else ""
    note = "" if recipe.get("gekocht") else (
        '<p class="hinweis">Neu: noch nicht nachgekocht. Angaben können Fehler enthalten.</p>'
    )
    return template.substitute(
        seite=html.escape(site["titel"]),
        slug=recipe["slug"],
        version=version,
        titel=html.escape(recipe["titel"]),
        kategorie=html.escape(recipe["kategorie"]),
        farbe=colour,
        bild=picture(recipe, "../"),
        intro=inline(recipe["intro"]),
        beschreibung=html.escape(recipe["intro"]),
        zeit=duration(recipe["zeit"]),
        wartezeit=wait,
        aufwand=html.escape(recipe["aufwand"]),
        hinweis=note,
        portionen=recipe["portionen"],
        einheit=html.escape(str(recipe.get("einheit", "Portionen"))),
        zutaten=ingredients_html(recipe),
        schritte="".join(f"<li><p>{inline(text)}</p></li>" for _, text in recipe["Zubereitung"]),
        tipps=f'<section class="tipps"><h2>Tipps</h2>{tips}</section>' if tips else "",
        reste=leftovers_html(leftovers),
        rueckmeldung=html.escape(f"{site['rueckmeldung']}?rezept={quote(recipe['titel'])}"),
        tags=tags,
    )


def main():
    site = yaml.safe_load((ROOT / "seite.yml").read_text(encoding="utf-8"))
    categories = site["kategorien"]
    recipes, errors = [], []
    for path in sorted((ROOT / "rezepte").glob("*.md")):
        try:
            recipes.append(parse(path, categories, site["tags"]))
        except (RecipeError, yaml.YAMLError) as error:
            errors.append(f"{path.relative_to(ROOT)}: {error}")
    if errors:
        sys.exit("\n".join(errors))
    recipes.sort(key=lambda recipe: unicodedata.normalize("NFD", recipe["titel"].lower()))

    shutil.rmtree(OUT, ignore_errors=True)
    (OUT / "rezepte").mkdir(parents=True)
    for name in ("style.css", "app.js"):
        shutil.copy(ROOT / "web" / name, OUT / name)
    shutil.copytree(ROOT / "rezepte/bilder", OUT / "bilder", ignore=shutil.ignore_patterns(".*"))

    # A new address after each change, so that no browser combines a new page with an old script.
    version = hashlib.sha256(b"".join((OUT / name).read_bytes() for name in ("style.css", "app.js"))).hexdigest()[:8]
    page = Template((ROOT / "web/rezept.html").read_text(encoding="utf-8"))
    leftovers = find_leftovers(recipes, site)
    for recipe in recipes:
        colour = categories[recipe["kategorie"]]
        (OUT / "rezepte" / f"{recipe['slug']}.html").write_text(
            recipe_page(page, recipe, leftovers[recipe["slug"]], colour, site, version), encoding="utf-8"
        )

    used = {recipe["kategorie"] for recipe in recipes}
    tabs = "".join(
        f'<button type="button" style="--k:{colour}" data-kategorie="{html.escape(name)}" '
        f'aria-pressed="false">{html.escape(name)}</button>'
        for name, colour in categories.items() if name in used
    )
    index = Template((ROOT / "web/index.html").read_text(encoding="utf-8"))
    (OUT / "index.html").write_text(index.substitute(
        version=version,
        einsenden=html.escape(site["einsenden"]),
        titel=html.escape(site["titel"]),
        untertitel=html.escape(site["untertitel"]),
        reiter=tabs,
        karten="\n".join(card(recipe, categories[recipe["kategorie"]], site) for recipe in recipes),
    ), encoding="utf-8")
    shopping = Template((ROOT / "web/einkaufsliste.html").read_text(encoding="utf-8"))
    (OUT / "einkaufsliste.html").write_text(shopping.substitute(
        version=version, seite=html.escape(site["titel"]), daten=shopping_data(recipes, site),
    ), encoding="utf-8")
    print(f"{len(recipes)} Rezepte gebaut: {OUT.name}/index.html")


if __name__ == "__main__":
    main()
