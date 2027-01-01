# Lieblingsrezepte

Rezeptsammlung als Webseite fürs Handy. Jede Datei in `rezepte/` ist ein Rezept.
Bei jedem Push auf `main` baut GitHub Actions die Seite neu und veröffentlicht sie.

## Neues Rezept

Datei `rezepte/mein-rezept.md` anlegen (Dateiname ohne Umlaute und Leerzeichen):

```markdown
---
titel: Mein Rezept
kategorie: Backen          # eine der Kategorien aus seite.yml
zeit: 45                   # Minuten
aufwand: mittel            # einfach, mittel oder aufwendig
hauptzutaten: [Äpfel, Zimt]  # 1 bis 4, stehen auf der Kachel, geschrieben wie unter "Zutaten"
portionen: 40
einheit: Stück             # optional, sonst "Portionen"
wartezeit: 1 Std. kühlen   # optional
tags: [vegan, Grillen]     # optional, nur Tags aus seite.yml
bild: mein-rezept.jpg      # optional, liegt in rezepte/bilder/
frage: Ist der Teig aufgegangen?  # optional, was wir von der ersten Person wissen wollen, die es kocht
gekocht: true              # erst eintragen, wenn das Rezept nachgekocht ist, dann ohne frage
---
Ein Satz zum Rezept.

## Zutaten
### Teig
- 300 g Mehl
- 1/2 TL Salz

## Zubereitung
1. Erster Schritt.
2. Zweiter Schritt.

## Tipps
- Optional.
```

- Mengen am Zeilenanfang der Zutaten werden umgerechnet, Mengen in der Zubereitung nicht.
  Dort also besser "das Mehl" statt "300 g Mehl" schreiben.
- Der Kochmodus zeigt zu jedem Schritt die Zutaten mit Menge. Der Build ordnet sie nach dem Namen dem ersten Schritt
  zu, der sie nennt. Ist das nicht eindeutig oder falsch, stehen die Zutaten in geschweiften Klammern am Ende des
  Schritts: `3. Den Zucker unterrühren. {240 g Zucker}`. Die Klammern erscheinen nicht auf der Seite.
- Zeiten in einem Schritt ("10 bis 15 Minuten", "1 Stunde") bekommen im Kochmodus von selbst einen Timer.
- Bei `einheit: Springform (Ø 26 cm)` lässt sich auf der Seite eine andere Größe wählen.
- Ohne `gekocht: true` steht unter dem Rezept der auffällige Kasten "Schon nachgekocht?", danach nur noch ein
  schlichter Knopf für Rückmeldungen. Die Zeile kommt dazu, sobald jemand es nachgekocht hat und Fehler korrigiert sind.
- `frage` ist eine kurze Ja/Nein-Frage zur unsichersten Stelle eines neuen Rezepts, bei der "Ja" heißt: passt so.
  Sie steht bei "Schon nachgekocht?", am Ende des Kochmodus und im Formular. Ist sie beantwortet, wird die Zeile gelöscht.
- Nach dem Absenden leitet Tally zurück auf die Seite: `index.html?danke=<Nummer>` nach "Rezept einsenden",
  `rezepte/<seite>.html?danke` nach einer Rückmeldung. Dort steht dann oben, dass alles angekommen ist. Die Adressen
  stehen in Tally unter Settings → Redirect on completion.
- Was aus einem eingesendeten Rezept geworden ist, steht in `einsendungen.yml`. Claude schreibt es beim
  Bearbeiten hinein, bei Bedarf mit einem Satz zum Grund. Der Browser merkt sich die Nummer der Einsendung, und die
  Startseite zeigt das Ergebnis auf demselben Gerät, bis es weggetippt wird.
  Bis dahin sieht die offene Seite alle 30 Sekunden nach, und mit "Jetzt nachsehen" sofort.
- Fehlt etwas, das nur die einsendende Person weiß, steht in `einsendungen.yml` eine `rueckfrage`. Sie erscheint beim
  Ergebnis, mit einem Knopf zum Formular für Rückmeldungen. `web/antwort.html` führt danach zurück zur Startseite.
- Die Startseite zeigt die neuesten Rezepte zuerst. "Neueste" sortiert danach, wann die Datei eines Rezepts ins
  Repository kam. Das liest der Build aus dem Git-Verlauf, einzutragen ist nichts. Spätere Änderungen zählen nicht,
  ein neuer Dateiname schon.
- Wer wiederkommt, sieht oben auf der Startseite einmal, welche Rezepte seitdem dazugekommen sind. Welche schon bekannt
  sind, merkt sich der Browser am Dateinamen: Ein umbenanntes Rezept gilt wieder als neu.
- `aufwand` bewertet die Handarbeit, nicht die Zeit im Ofen. **einfach:** wenige Handgriffe, eine Schüssel oder ein Topf.
  **mittel:** mehrere Teile, viel Schneiden oder Schritte, bei denen man aufpassen muss. **aufwendig:** viele Stücke
  einzeln formen, füllen oder überziehen, oder mehrere anspruchsvolle Schritte.
- Die Einkaufsliste zählt Zutaten mit gleichem Namen zusammen. Mehrzahl ("Zwiebel", "Zwiebeln") und andere
  Schreibweisen stehen in `seite.yml` unter `einkaufsliste`. Fehlt eine Mehrzahl, meldet das der Build.
  Wo etwas im Laden steht, legt `abteilungen` fest. Auch das meldet der Build, wenn es bei einer Zutat fehlt.
  Aus derselben Tabelle nimmt die Rezeptseite das passende Wort, wenn die Menge geändert wird ("1 Ei", "2 Eier").
  Angaben wie "weich", die beim Einkaufen egal sind, stehen dort unter `unwichtig`.
  Dieselben Namen erkennen auch, was jemand selbst auf die Liste schreibt ("2 Zwiebeln"), und werden beim Tippen
  vorgeschlagen. Weitere Vorschläge wie Klopapier stehen unter `vorschlaege`.
  Ein Haken gilt bis zu der Menge, bei der er gesetzt wurde: Wird es mehr, ist er weg, wird es weniger, bleibt er.
  Wird ein Rezept umbenannt oder entfernt, meldet die Liste es als nicht gefunden.
- "Geteilte Liste" macht aus den Listen auf mehreren Handys eine. Eine zweite Liste gibt es nicht. Das braucht eine Firebase Realtime Database, deren
  Adresse in `seite.yml` unter `gemeinsam` steht. Fehlt die Zeile, schickt "Teilen" wie bisher nur eine Kopie.
  Die Regeln der Datenbank stehen in `regeln.json`. Sie werden in der Firebase-Konsole unter Realtime Database → Regeln
  eingefügt und nach jeder Änderung an der Datei dort erneuert. Zugriff auf eine Liste hat, wer ihren Link kennt; alle
  Listen auflisten kann niemand. Die andere Person muss zusagen, bevor ihr Handy etwas sendet. "Nicht mehr teilen"
  löscht die Liste auf dem Server für alle. Listen, die niemand beendet, bleiben dort liegen; `start` sagt, seit wann.
- `web/datenschutz.html` sagt, was wo gespeichert wird. Kommt ein Dienst dazu oder fällt einer weg, dort anpassen.
- Die Kacheln der Startseite nennen die `hauptzutaten`: was das Gericht ausmacht, das Wichtigste zuerst. Der Build prüft,
  dass jede auch unter "Zutaten" steht. In `seite.yml` stehen unter `suche` andere Wörter für dasselbe, etwa "Porree" für "Lauch".
- "Kochen, was da ist" (`web/zuhause.html`) findet Rezepte zu ein paar Zutaten. Was zusätzlich passt, etwa Gouda bei "Käse",
  steht in `seite.yml` unter `passt_auch`. Ganze Wörter wie "grüne Bohnen" bei "Bohnen" findet die Seite selbst.
  Wörter, die sie überlesen soll ("Rest Sahne"), stehen unter `nebensache`. Mehrere Zutaten auf einmal gehen auch,
  mit Komma oder "und" dazwischen.
- Die Zeile "Reste" unter einem Rezept (z. B. "Eiweiß übrig?") entsteht von selbst aus den Zutaten. Sie erscheint nur,
  wenn ein anderes Rezept den Rest braucht. Was als Rest zählt, steht in `seite.yml` unter `reste`.
- Nach dem ersten Besuch funktioniert die Seite auch ohne Internet: `web/sw.js` legt alle Seiten im Browser ab, nur Fotos
  nicht. Mit Verbindung kommt immer der neueste Stand. Bei schwachem Empfang erscheint nach 3 Sekunden die Kopie.
- "Als App installieren" steht auf der Startseite nur auf Handys und Tablets, nicht in der installierten App. Kann der
  Browser es selbst, öffnet der Knopf dessen Fenster, sonst zeigt er die Schritte für diesen Browser (`installSteps` in
  `web/app.js`). Ändert ein Browser seine Menüs, dort anpassen. Ist die App da, verschwindet er: in
  Chrome sofort, in anderen Browsern auf Android nach dem ersten Öffnen der App, auf dem iPhone nach "Ist installiert".
- Die Seite ist öffentlich: Texte und Fotos aus Büchern oder von anderen Seiten nicht übernehmen,
  Zubereitung in eigenen Worten schreiben. Handyfotos vorher ohne Standortdaten exportieren und verkleinern.

Mit Claude geht es einfacher: das Repository in Claude Code öffnen und einen Link oder ein Foto schicken.
Den Ablauf dafür beschreibt `CLAUDE.md`.

## Lokal ansehen

```bash
pip install pyyaml
python3 build.py
python3 -m http.server -d _site
```

## Veröffentlichen

Einmalig im Repository unter Settings → Pages als Source "GitHub Actions" wählen.
