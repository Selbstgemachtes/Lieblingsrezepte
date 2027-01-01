#!/usr/bin/env python3
"""Turn rezepte/*.md into a static site in _site/."""
import difflib
import hashlib
import html
import json
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path
from string import Template
from urllib.parse import quote

import yaml

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "_site"
# logo.png is square, for Apple devices, which round it themselves. Android cuts logo-voll.png into the shape of its icons.
# - Both files *.webmanifest offer it. Firefox ignores one without a name, so the start page has a file with a name. The other
#   pages have the one without, because Chrome would show that name instead of the recipe's on the home screen.
# - On those pages Firefox would prefer the apple-touch-icon, but only if "rel" says nothing else. The word "iphone" there
#   hides it, so that Firefox takes the round logo-rund.png.
# - Only the start page can be installed as an app. Its start.webmanifest keeps one address without a version: Chrome on
#   Android recognises the installed app by exactly this address, see installButton() in web/app.js.
ASSETS = (
    "style.css", "app.js", "modus.js", "logo.svg", "logo-rund.png", "logo-voll.png", "logo.png",
    "start.webmanifest", "symbol.webmanifest",
)
QUICK_MINUTES = 30
TIN_SIZES = (20, 24, 26, 28)  # Springform diameters to choose from, in cm
TIN = re.compile(r"^Springform \(Ø (\d+) cm\)$")
REQUIRED = ("titel", "kategorie", "zeit", "aufwand", "hauptzutaten", "portionen")
MAIN_INGREDIENTS = 4  # at most, on a card of the start page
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
# What people also type into the shopping list.
OWN_UNIT_FORMS = {"Flasche": "Flaschen", "Packung": "Packungen", "Tüte": "Tüten", "Kiste": "Kisten", "Rolle": "Rollen", "Netz": "Netze"}
OWN_UNITS = {
    **UNITS, "Gramm": ("g", 1), "Kilo": ("g", 1000), "Liter": ("ml", 1000), "Pck": ("Päckchen", 1), "Pkg": ("Packung", 1),
    **{form: (one, 1) for one, many in OWN_UNIT_FORMS.items() for form in (one, many)},
}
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


def rounding(text):
    """What a converted amount is rounded to: half an egg or a quarter spoon can be measured, 1.18 can't."""
    unit = UNIT.match(text)
    if not unit:
        return 0.5
    if unit.group(1) in ("g", "ml"):
        return 1
    return 0 if UNITS[unit.group(1)][0] in ("g", "ml") else 0.25


def both_forms(word, one, many):
    """The tag's attributes with which the page changes "2 Eier" to "1 Ei", or nothing where both are the same."""
    return f' data-eins="{html.escape(one)}" data-viele="{html.escape(many)}"' if one != many and word in (one, many) else ""


def ingredient(text, names):
    """Mark leading amounts, and the word they count, so the page can rescale them."""
    match = AMOUNT.match(text)
    if not match:
        return f"<span>{inline(text)}</span>"
    low, high, rest = match.groups()
    amounts = "–".join(
        f'<b data-menge="{to_number(n):g}" data-rundung="{rounding(rest):g}">{html.escape(n)}</b>' for n in (low, high) if n
    )
    unit = UNIT.match(rest)
    if unit:
        word = unit.group(1)
        one = UNITS[word][0]
        amounts += f" <b{both_forms(word, one, UNIT_FORMS.get(one, one))}>{html.escape(word)}</b>"
        rest = rest[unit.end():]
    else:
        word = re.match(r"[^(,]*", rest).group().strip()
        one = names["einzahl"].get(word, word)
        forms = both_forms(word, one, names["mehrzahl"].get(one, one))
        if forms:
            return f"<span>{amounts} <span{forms}>{html.escape(word)}</span>{inline(rest[len(word):])}</span>"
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
    if "schnell" in tags:
        raise RecipeError("'schnell' wird automatisch vergeben, bitte weglassen")
    unknown = [tag for tag in tags if tag not in allowed]
    if unknown:
        raise RecipeError(f"unbekannte Tags: {', '.join(unknown)} (erlaubt: {', '.join(allowed)})")
    if "vegan" in tags:
        tags.append("vegetarisch")
    quick = recipe["zeit"] <= QUICK_MINUTES and not recipe.get("wartezeit")
    return [tag for tag in allowed if tag in tags] + (["schnell"] if quick else [])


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
    if "frage" in recipe:
        if recipe.get("gekocht"):
            raise RecipeError("'frage' ist mit 'gekocht: true' beantwortet, bitte die Zeile löschen")
        if not isinstance(recipe["frage"], str) or not recipe["frage"].endswith("?"):
            raise RecipeError("'frage' muss eine Frage mit Fragezeichen sein")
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
    check_main_ingredients(recipe)
    return recipe


def picture(recipe, base):
    if not recipe.get("bild"):
        return ""
    src = html.escape(f"{base}bilder/{recipe['bild']}")
    return f'<img class="foto" src="{src}" alt="" loading="lazy">'


def plain_name(text):
    """The name of an ingredient as it is written in the recipe, without amount, unit, details and purpose."""
    match = AMOUNT.match(text)
    name = UNIT.sub("", match.group(3)) if match else text
    return re.split(r"\s*\(|,|\s+(?:zum|zur|für)\s", name)[0].strip()


def check_main_ingredients(recipe):
    """The ingredients on the card are chosen by hand, but each must be one of the recipe's own."""
    chosen = recipe["hauptzutaten"]
    if not isinstance(chosen, list) or len(chosen) > MAIN_INGREDIENTS or len(set(map(str, chosen))) < len(chosen):
        raise RecipeError(f"'hauptzutaten' muss eine Liste mit höchstens {MAIN_INGREDIENTS} verschiedenen Zutaten sein")
    own = list(dict.fromkeys(plain_name(text) for kind, text in recipe["Zutaten"] if kind == "item"))
    unknown = [str(name) for name in chosen if name not in own]
    if unknown:
        raise RecipeError(f"'hauptzutaten' nicht unter den Zutaten: {', '.join(unknown)} (möglich: {', '.join(own)})")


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
    notes = [note for note in notes if note not in names["unwichtig"]]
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
        "unwichtig": settings.get("unwichtig") or [],
    }


def line_keys(recipe, names):
    """For each ingredient the key under which a browser remembers that it is already there, or None for water.

    The key is the line itself: if the recipe changes, the ingredient returns to the shopping list instead of missing.
    """
    keys, seen = [], {}
    for kind, text in recipe["Zutaten"]:
        if kind == "group":
            continue
        seen[text] = seen.get(text, 0) + 1
        water = shopping_item(text, False, names)["name"] == "Wasser"
        keys.append(None if water else text if seen[text] == 1 else f"{text} #{seen[text]}")
    return keys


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


def known_names(data, names, site):
    """For each spelling of an ingredient, in lower case, its name and plural, to recognise what people type in."""
    found = {}

    def learn(spelling, name):
        found.setdefault(spelling.lower(), (name, names["mehrzahl"].get(name, name)))

    for one, many in names["mehrzahl"].items():
        learn(one, one)
        learn(many, one)
    for recipe in data.values():
        for item in recipe["zutaten"]:
            learn(item["name"], item["name"])
            learn(item["text"], item["name"])
    for spelling, name in names["gleich"].items():
        one = names["einzahl"].get(name, name)
        learn(spelling, one)
        learn(one, one)
    for name, others in (site.get("suche") or {}).items():
        if name.lower() in found:
            for other in others:
                learn(other, found[name.lower()][0])
    return found


def shop_sections(data, names, site):
    """For each product the number of its section in the shop."""
    found = {}
    for place, products in enumerate(site["einkaufsliste"]["abteilungen"].values()):
        for name in products:
            if name.lower() in found:
                print(f"Hinweis: seite.yml: '{name}' steht unter 'abteilungen' zweimal")
            found[name.lower()] = place
    listed = {names["gleich"].get(name, name) for name in site["einkaufsliste"]["vorschlaege"]}
    listed = {names["einzahl"].get(name, name) for name in listed}
    used = {item["name"] for recipe in data.values() for item in recipe["zutaten"]} - {"Eigelb", "Eiweiß"}  # bought as eggs
    for name in sorted((used | listed | set(names["mehrzahl"])) - {"Eigelb", "Eiweiß"}):
        if name.lower() not in found:
            print(f"Hinweis: seite.yml: '{name}' fehlt unter 'abteilungen'")
    return found


def shopping_data(recipes, site):
    """Everything the shopping list page needs."""
    names = ingredient_names(site)
    data = {}
    for recipe in recipes:
        items, optional, keys = [], False, iter(line_keys(recipe, names))
        for kind, text in recipe["Zutaten"]:
            if kind == "group":
                optional = "nach Wunsch" in text
                continue
            item = shopping_item(text, optional, names)
            item["zeile"] = next(keys)
            if not item["zeile"]:
                continue
            if item["menge"] and not item["einheit"] and item["name"] not in names["mehrzahl"]:
                print(f"Hinweis: {recipe['slug']}: Mehrzahl von '{item['name']}' fehlt in seite.yml")
            items.append(item)
        data[recipe["slug"]] = {
            "titel": recipe["titel"], "portionen": recipe["portionen"],
            "einheit": str(recipe.get("einheit", "Portionen")), "zutaten": items,
            "form": tin_size(recipe),
        }
    sections = shop_sections(data, names, site)
    return {
        "abteilungen": list(site["einkaufsliste"]["abteilungen"]), "abteilung": sections,
        "einheiten": UNIT_FORMS | OWN_UNIT_FORMS, "formen": TIN_SIZES, "rezepte": data,
        "namen": known_names(data, names, site), "eigeneEinheiten": {word.lower(): unit for word, unit in OWN_UNITS.items()},
        "vorschlaege": site["einkaufsliste"]["vorschlaege"], "gemeinsam": site.get("gemeinsam") or "",
    }


def home_data(shopping, recipes, site):
    """What the page "Kochen, was da ist" needs: the data of the shopping list and more about each recipe."""
    more = {
        recipe["slug"]: {
            "zeit": recipe["zeit"], "kategorie": recipe["kategorie"], "farbe": site["kategorien"][recipe["kategorie"]],
            "vegetarisch": "vegetarisch" in recipe["tags"],
            "text": f"{duration(recipe['zeit'])}{f' + {wait}' if (wait := recipe.get('wartezeit')) else ''} · {recipe['aufwand']}",
        } for recipe in recipes
    }
    also = site.get("passt_auch") or {}
    used = {item["name"] for recipe in shopping["rezepte"].values() for item in recipe["zutaten"]}
    for name in sorted({name for names in also.values() for name in names} - used):
        print(f"Hinweis: seite.yml: '{name}' unter 'passt_auch' kommt in keinem Rezept vor")
    left_over = (site.get("reste") or {}).get("bleibt") or {}  # whoever types these in wants to use them up
    return shopping | {
        "rezepte": {slug: recipe | more[slug] for slug, recipe in shopping["rezepte"].items()},
        "vorschlaege": list(also),
        "namen": {name.lower(): (name, name) for name in also} | shopping["namen"],
        "nebensache": site.get("nebensache") or [],
        "passtAuch": {name.lower(): names for name, names in also.items()},
        "grundzutaten": site.get("grundzutaten") or [],
        "alltaeglich": [name for name in site.get("alltaeglich") or [] if name not in left_over],
    }


def script_json(data):
    return json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")


def split_step(text):
    """Separate a step from the ingredients named for it in braces at its end: "Zucker unterrühren. {240 g Zucker}"."""
    match = re.match(r"^(.*?)\s*\{([^{}]*)\}$", text)
    return (match.group(1), [name for name in match.group(2).split(", ") if name]) if match else (text, None)


def same_word(one, other):
    """Compare two words regardless of a German ending."""
    short, long = sorted((one, other), key=len)
    endings = ("", "s", "es", "e", "n", "en") if len(short) > 2 else ("", "s", "es")  # "Ein" is not an egg
    return long.startswith(short) and long[len(short):] in endings


def named_group(text, groups):
    """The group a step refers to, by its full name or, if only one group has it, by the last part of the name."""
    text = text.lower()
    found = [group for group in groups if group.lower() in text]
    if not found:
        found = [group for group in groups if re.search(rf"\b{re.escape(re.split('[ -]', group)[-1].lower())}\b", text)]
    return found[0] if len(found) == 1 else None


def step_ingredients(recipe, names):
    """For each step the positions of the ingredients to show with it in cooking mode.

    An ingredient belongs to the first step that names it. Where that is not clear, nothing is shown,
    because a wrong amount is worse than none, and the build asks for the names in braces.
    """
    lines, group = [], None
    for kind, text in recipe["Zutaten"]:
        if kind == "group":
            group = text
            continue
        item = shopping_item(text, False, names)
        forms = f"{item['text']} {item['name']} {item['mehrzahl']}"
        lines.append({
            "group": group, "amount": item["menge"], "name": item["text"],
            "text": re.sub(r"\s*\([^)]*\)", "", text),
            "words": {word.lower() for word in re.findall(r"\w+", forms) if word[0].isupper()},
        })
    groups = list(dict.fromkeys(line["group"] for line in lines if line["group"]))
    steps = [split_step(text) for _, text in recipe["Zubereitung"]]
    result, placed, unclear = [[] for _ in steps], set(), set()

    def hint(text):
        print(f"Hinweis: {recipe['slug']}: {text}")

    for step, (_, wanted) in enumerate(steps):
        for name in wanted or []:
            found = [i for i, line in enumerate(lines) if name in (line["text"], line["name"])]
            if not found or len({lines[i]["text"] for i in found}) > 1:
                raise RecipeError(f"Schritt {step + 1}: '{name}' ist keine eindeutige Zutat")
            pick = next((i for i in found if i not in placed), found[0])
            result[step].append(pick)
            placed.add(pick)

    for step, (text, wanted) in enumerate(steps):
        if wanted is not None:
            continue
        everything = re.search(r"\b(?:[Aa]lle|übrigen) Zutaten\b( für )?", text)
        if everything:
            group = named_group(text[everything.end():], groups)
            if everything.group(1) and not group:
                hint(f"Schritt {step + 1}: unklar, welche Zutaten gemeint sind, bitte in {{}} angeben")
                unclear.update(range(len(lines)))
                continue
            result[step] = [i for i, line in enumerate(lines) if not group or line["group"] == group]
            placed.update(result[step])
            continue
        matches = []
        nouns = [names["gleich"].get(word, word) for word in re.findall(r"\w+", text) if word[0].isupper()]
        for word in dict.fromkeys(noun.lower() for noun in nouns):
            found = [i for i, line in enumerate(lines) if any(same_word(word, own) for own in line["words"])]
            if not found and (len(word) >= 4 or word == "öl"):  # "Sahne" for "Schlagsahne"
                stem = word[:-1] if word[-1] in "sn" else word
                found = [i for i, line in enumerate(lines) if any(own.endswith((word, stem)) for own in line["words"])]
            open_lines = [i for i in found if i not in placed and lines[i]["amount"]]
            if open_lines and open_lines not in matches:
                matches.append(open_lines)
        sure = {lines[found[0]]["group"] for found in matches if len(found) == 1}
        group = named_group(text, groups) or (sure.pop() if len(sure) == 1 else None)
        for found in matches:
            if len(found) > 1:
                found = [i for i in found if group and lines[i]["group"] == group] or found
            if len(found) > 1:
                options = " oder ".join(lines[i]["text"] for i in found)
                hint(f"Schritt {step + 1}: {options}? Bitte in {{}} angeben")
                unclear.update(found)
                continue
            result[step] += found
            placed.update(found)
    for i, line in enumerate(lines):
        if line["amount"] and i not in placed | unclear:
            hint(f"'{line['text']}' kommt in keinem Schritt vor, bitte dort in {{}} angeben")
    return [sorted(set(found)) for found in result]


def check_style(recipe):
    """Point out slips against the writing rules that would split the shopping list or crowd cooking mode."""
    for kind, text in recipe["Zutaten"]:
        if kind == "item" and " oder " in re.sub(r"\([^)]*\)", "", text):
            print(f"Hinweis: {recipe['slug']}: Alternative bitte in Klammern: '{text}'")
    for number, (_, text) in enumerate(recipe["Zubereitung"], 1):
        if len(re.findall(r"[.!?](?=\s|$)", split_step(text)[0])) > 3:
            print(f"Hinweis: {recipe['slug']}: Schritt {number} hat mehr als drei Sätze")


def compare_names(slug, recipes, site):
    """Print the ingredient names of one recipe that no other recipe uses, with similar ones already in use."""
    names, own, others = ingredient_names(site), {}, {}
    for recipe in recipes:
        found = own if recipe["slug"] == slug else others
        for kind, text in recipe["Zutaten"]:
            if kind == "item":
                item = shopping_item(text, False, names)
                found.setdefault(item["name"], set()).add(item["einheit"] or ("Stück" if item["menge"] else ""))
    if not own:
        sys.exit(f"Kein Rezept mit Zutaten: {slug}")

    def similar(one, other):
        one, other = one.lower(), other.lower()
        inside = min(len(one), len(other)) >= 4 and (one in other or other in one)
        return inside or difflib.SequenceMatcher(None, one, other).ratio() >= 0.75

    print(f"Einkaufsliste, Vergleich für {slug}:")
    for name, units in own.items():
        if name not in others:
            near = ", ".join(other for other in others if similar(name, other))
            print(f"  neu: {name}" + (f" (ähnlich: {near})" if near else ""))
        elif units - {""} and others[name] - {""} and not units & others[name]:
            print(f"  andere Einheit: {name} in {', '.join(sorted(units - {''}))}, "
                  f"sonst in {', '.join(sorted(others[name] - {''}))}")


def ingredients_html(recipe, names):
    parts, is_open, keys = [], False, iter(line_keys(recipe, names))
    for kind, text in recipe["Zutaten"]:
        if kind == "group":
            parts.append(("</ul>" if is_open else "") + f"<h3>{inline(text)}</h3>")
            is_open = False
            continue
        if not is_open:
            parts.append('<ul class="zutaten">')
            is_open = True
        key = next(keys)
        line = f' data-zeile="{html.escape(key)}"' if key else ""
        parts.append(f'<li><label><input type="checkbox" autocomplete="off"{line}>{ingredient(text, names)}</label></li>')
    return "\n".join(parts) + "</ul>"


def feedback_url(recipe, site):
    # "seite" is where Tally sends people back to.
    question = f"&frage={quote(recipe['frage'])}" if recipe.get("frage") else ""
    return html.escape(f"{site['rueckmeldung']}?rezept={quote(recipe['titel'])}&seite={recipe['slug']}{question}")


def feedback_html(recipe, site):
    """The way to the feedback form, more prominent until someone has confirmed the recipe."""
    url = feedback_url(recipe, site)
    if recipe.get("gekocht"):
        return f'<p class="rueckmeldung"><a class="knopf leise" href="{url}">Rückmeldung geben</a></p>'
    text = "<p>Dieses Rezept ist noch neu. Hat es geklappt, oder sollen wir etwas ändern?</p>"
    if recipe.get("frage"):
        text = (
            "<p>Dieses Rezept ist noch neu. Uns interessiert besonders:</p>"
            f'<p class="frage">{html.escape(recipe["frage"])}</p>'
        )
    return (
        f'<section class="rueckmeldung neu"><h2>Schon nachgekocht?</h2>{text}'
        f'<a class="knopf" href="{url}">Rückmeldung geben</a></section>'
    )


def newest_first():
    """For each recipe file its place in the order of adding, 1 for the latest commit. One not committed yet is missing."""
    def git(*arguments):
        return subprocess.run(["git", *arguments], cwd=ROOT, capture_output=True, text=True, check=True).stdout

    try:
        if git("rev-parse", "--is-shallow-repository").strip() == "true":
            raise OSError("history is incomplete")
        log = git("log", "--no-renames", "--diff-filter=A", "--format=tformat:commit", "--name-only", "--", "rezepte/*.md")
    except (OSError, subprocess.CalledProcessError):
        print("Hinweis: Ohne vollständigen Git-Verlauf ist die Sortierung 'Neueste' nicht möglich")
        return {}
    places, commit = {}, 0
    for line in filter(None, log.splitlines()):
        if line == "commit":
            commit += 1
        else:
            places.setdefault(Path(line).stem, commit)
    return places


def card(recipe, colour, site, place, position):
    ingredients = [text for kind, text in recipe["Zutaten"] if kind == "item"]
    items = [shopping_item(text, False, ingredient_names(site)) for text in ingredients]
    both = [item[form] for item in items for form in ("name", "mehrzahl")]  # "Zwiebeln" also finds "1 Zwiebel"
    words = [recipe["titel"], recipe["kategorie"], recipe["intro"], *recipe["tags"], *ingredients, *both]
    text = " ".join(words)
    words += [other for word, others in (site.get("suche") or {}).items() if word in text for other in others]
    wait = f" + {recipe['wartezeit']}" if recipe.get("wartezeit") else ""
    note = f"{duration(recipe['zeit'])}{wait} · {recipe['aufwand']}"
    count = count_ingredients(recipe, site)
    main = ", ".join(name.replace(" ", "\u00a0") for name in recipe["hauptzutaten"])  # keeps "Rote Bete" on one line
    return (
        f'<li class="karte" style="--k:{colour}" data-kategorie="{html.escape(recipe["kategorie"])}" '
        f'data-vegetarisch="{str("vegetarisch" in recipe["tags"]).lower()}" data-zeit="{recipe["zeit"]}" data-aufwand="{EFFORT.index(recipe["aufwand"])}" data-zutaten="{count}" data-neueste="{place}" data-name="{position}" '
        f'data-tags="{html.escape(" ".join(recipe["tags"]).lower())}" '
        f'data-suche="{html.escape(search_text(words))}"><a href="rezepte/{recipe["slug"]}.html">'
        f'<strong>{html.escape(recipe["titel"])}</strong>{picture(recipe, "")}<span class="text">'
        f'<span>{html.escape(note)}<span class="zutatenzahl" hidden> · {count}&nbsp;Zutaten</span></span>'
        f"<span>{html.escape(main)}</span></span></a></li>"
    )


def leftovers_html(leftovers):
    lines = []
    for name, others in leftovers:
        links = ", ".join(
            f'<a href="{other["slug"]}.html" data-vegetarisch="{str("vegetarisch" in other["tags"]).lower()}">'
            f'{html.escape(other["titel"])}</a>' for other in others
        )
        lines.append(f"<p>{html.escape(name)} übrig? Passt in: <span>{links}</span></p>")
    return f'<section class="tipps" id="reste"><h2>Reste</h2>{"".join(lines)}</section>' if lines else ""


def steps_html(recipe, names):
    parts = []
    for (_, text), found in zip(recipe["Zubereitung"], step_ingredients(recipe, names)):
        used = f' data-zutaten="{" ".join(map(str, found))}"' if found else ""
        parts.append(f"<li{used}><p>{inline(split_step(text)[0])}</p></li>")
    return "".join(parts)


def tin_size(recipe):
    match = TIN.match(str(recipe.get("einheit", "")))
    return int(match.group(1)) if match else None


def tins_html(recipe):
    own = tin_size(recipe)
    if not own:
        return ""
    buttons = "".join(
        f'<button type="button" data-form="{size}" aria-pressed="{str(size == own).lower()}">{size} cm</button>'
        for size in sorted({own, *TIN_SIZES})
    )
    return (
        f'<div class="formen" role="group" aria-label="Größe der Springform" data-original="{own}">{buttons}</div>'
        '<p id="backzeit" role="status" hidden></p>'
    )


def recipe_page(template, recipe, leftovers, colour, site, version):
    tags = "".join(
        f'<a href="../index.html?q={html.escape(tag)}">{html.escape(tag)}</a>' for tag in recipe["tags"]
    )
    tips = "".join(f"<p>{inline(text)}</p>" for _, text in recipe["Tipps"])
    wait = f"<li>+ {html.escape(str(recipe['wartezeit']))}</li>" if recipe.get("wartezeit") else ""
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
        portionen=recipe["portionen"],
        einheit="Springform" if tin_size(recipe) else html.escape(str(recipe.get("einheit", "Portionen"))),  # the buttons below show its size
        zutaten=recipe["zutatenliste"],
        formen=tins_html(recipe),
        schritte=recipe["schritte"],
        tipps=f'<section class="tipps"><h2>Tipps</h2>{tips}</section>' if tips else "",
        reste=leftovers_html(leftovers),
        rueckmeldung=feedback_html(recipe, site),
        tags=tags,
    )


def heading_html(site):
    """The site's title with its first part, titel_betont in seite.yml, in green."""
    title, strong = site["titel"], site.get("titel_betont") or ""
    if not title.startswith(strong):
        sys.exit("seite.yml: 'titel' muss mit 'titel_betont' beginnen")
    return f"<b>{html.escape(strong)}</b>{html.escape(title[len(strong):])}"


def submissions(recipes):
    """What became of each upload, for the message on the start page (web/app.js)."""
    entries = yaml.safe_load((ROOT / "einsendungen.yml").read_text(encoding="utf-8")) or {}
    titles = {recipe["slug"]: recipe["titel"] for recipe in recipes}
    result, lists, flags = {}, ("online", "vorhanden", "aehnlich"), ("offen", "abgelehnt")
    texts = ("grund", "rueckfrage")
    for number, entry in entries.items():
        where = f"einsendungen.yml: {number}"
        if not isinstance(number, str) or not re.fullmatch(r"\w+", number):
            sys.exit(f"{where}: Nummer bitte in Anführungszeichen")
        if not isinstance(entry, dict) or not set(entry) - set(texts) or set(entry) - {*lists, *flags, *texts}:
            sys.exit(f"{where}: erlaubt sind {', '.join((*lists, *flags, *texts))}")
        shown = {flag: True for flag in flags if entry.get(flag)}
        for name in texts:
            if not isinstance(entry.get(name, ""), str) or len(entry.get(name, "")) > 200:
                sys.exit(f"{where}: {name} ist ein kurzer Satz, höchstens 200 Zeichen")
        words = {name: entry[name] for name in texts if entry.get(name)}
        if not words and (shown or entry.get("aehnlich")):
            sys.exit(f"{where}: grund oder rueckfrage fehlt")
        for state in lists:
            slugs = entry.get(state, [])
            if not isinstance(slugs, list):
                sys.exit(f"{where}: {state} braucht eine Liste, zum Beispiel [mohnkuchen]")
            for slug in slugs:
                if slug in titles:
                    shown.setdefault(state, []).append([slug, titles[slug]])
                else:
                    print(f"Hinweis: {where}: Rezept '{slug}' gibt es nicht")
        if shown:
            result[number] = shown | words
    return result


def offline_copy(assets_version):
    """Write the service worker with the list of files to keep on the device. Its name changes when any of them does."""
    version = hashlib.sha256()
    addresses = []
    for path in sorted(OUT.rglob("*")):
        file = path.relative_to(OUT).as_posix()
        if path.is_dir() or file.startswith("bilder/") or path.suffix in (".json", ".txt", ".webmanifest"):
            continue
        version.update(file.encode() + path.read_bytes())
        # The pages ask for these with their version, see main().
        addresses.append(f"{file}?v={assets_version}" if file in ASSETS else file)
    worker = (ROOT / "web/sw.js").read_text(encoding="utf-8")
    worker = worker.replace("$version", version.hexdigest()[:8]).replace("$files", json.dumps(addresses, indent=2))
    (OUT / "sw.js").write_text(worker, encoding="utf-8")


def main():
    site = yaml.safe_load((ROOT / "seite.yml").read_text(encoding="utf-8"))
    categories = site["kategorien"]
    recipes, errors = [], []
    for path in sorted((ROOT / "rezepte").glob("*.md")):
        try:
            recipe = parse(path, categories, site["tags"])
            recipe["schritte"] = steps_html(recipe, ingredient_names(site))
            recipe["zutatenliste"] = ingredients_html(recipe, ingredient_names(site))
            check_style(recipe)
            recipes.append(recipe)
        except (RecipeError, yaml.YAMLError) as error:
            errors.append(f"{path.relative_to(ROOT)}: {error}")
    if errors:
        sys.exit("\n".join(errors))
    recipes.sort(key=lambda recipe: unicodedata.normalize("NFD", recipe["titel"].lower()))

    shutil.rmtree(OUT, ignore_errors=True)
    (OUT / "rezepte").mkdir(parents=True)
    for name in ASSETS:
        shutil.copy(ROOT / "web" / name, OUT / name)
    shutil.copytree(ROOT / "web/schrift", OUT / "schrift")
    shutil.copytree(ROOT / "rezepte/bilder", OUT / "bilder", ignore=shutil.ignore_patterns(".*"))

    # A new address after each change, so that no browser combines a new page with an old script.
    version = hashlib.sha256(b"".join((OUT / name).read_bytes() for name in ASSETS)).hexdigest()[:8]
    page = Template((ROOT / "web/rezept.html").read_text(encoding="utf-8"))
    leftovers = find_leftovers(recipes, site)
    if any(recipe["slug"] == "antwort" for recipe in recipes):
        sys.exit("rezepte/antwort.md: Der Name ist vergeben, bitte einen anderen wählen")
    shutil.copy(ROOT / "web/antwort.html", OUT / "rezepte/antwort.html")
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
    places = newest_first()
    # Newest first, like the page sorts them, so that nothing jumps when it opens.
    cards = sorted(
        (places.get(recipe["slug"], 0), recipe["zeit"], position, recipe) for position, recipe in enumerate(recipes)
    )
    index = Template((ROOT / "web/index.html").read_text(encoding="utf-8"))
    (OUT / "index.html").write_text(index.substitute(
        version=version,
        einsenden=html.escape(site["einsenden"]),
        rueckmeldung=html.escape(site["rueckmeldung"]),
        titel=html.escape(site["titel"]),
        ueberschrift=heading_html(site),
        untertitel=html.escape(site["untertitel"]),
        reiter=tabs,
        karten="\n".join(card(recipe, categories[recipe["kategorie"]], site, place, position) for place, _, position, recipe in cards),
    ), encoding="utf-8")
    shopping = shopping_data(recipes, site)
    for name, data in (("einkaufsliste.html", shopping), ("zuhause.html", home_data(shopping, recipes, site)), ("datenschutz.html", None)):
        template = Template((ROOT / "web" / name).read_text(encoding="utf-8"))
        (OUT / name).write_text(template.substitute(
            version=version, seite=html.escape(site["titel"]), reiter=tabs, daten=script_json(data),
        ), encoding="utf-8")
    (OUT / "einsendungen.json").write_text(json.dumps(submissions(recipes), ensure_ascii=False), encoding="utf-8")
    offline_copy(version)
    print(f"{len(recipes)} Rezepte gebaut: {OUT.name}/index.html")
    if len(sys.argv) > 1:
        compare_names(sys.argv[1], recipes, site)


if __name__ == "__main__":
    main()
