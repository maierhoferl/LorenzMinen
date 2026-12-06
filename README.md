# ⛏️ LorenzMinen

Aufbauspiel für Kinder (9–10 Jahre) im Browser: in der Schweiz Minen graben, Rohstoffe hacken,
in der Presse zu neuen Sachen formen und daraus Häuser, Brücken, Bahnhöfe und ein Schloss bauen.

## Steuerung

| Taste | Was passiert |
|---|---|
| Pfeile / WASD | laufen |
| **E** (halten) oder Klick aufs Nachbarfeld | Hacke: Baum fällen, Mine graben (5× vor Berg), Loch in die Wiese graben (3×), Rohstoff abbauen, Presse benutzen, Wasser pumpen |
| **Leertaste** | springen (über Felsen, Flüsse, Zäune), in die Mine hinein / an der Leiter wieder raus |
| **B** | bauen (Klick auf Platz, Esc = fertig, 🧹 = abreissen mit voller Rückgabe) |
| **Q** | Bombe legen: draussen → neue, reichere Mine; in der Mine → 3×3 freisprengen |
| **F** | Feuerwerk zünden |
| **C** | Analyse-Cockpit: Fortschritt, Engpässe, Tempo, Minen-Mischungen |
| **+ / − / Mausrad** | zoomen |

Auf Tablets erscheint ein Steuerkreuz.

## Spielidee
- Jede Mine hat eine eigene, feste Rohstoff-Mischung, abhängig von der Region (Jura: Salz, Ton, Lehm · Mittelland: Lehm, Ton, Kupfer, Nickel · Alpen: Bergkristall, Gold, Edelsteine). Bomben-Minen haben mehr Edelsteine.
- In jeder Bomben-Mine steckt ein ♾️ **Bomben-Bonus**: wer ihn aushackt, hat ab dann unendlich viele Bomben.
- 🧱 **Selbst-Bau** (im Bau-Menü unten): einzelne Blöcke – Holzwand, Stein-/Ziegelmauer, Fenster, Dach, Goldblock, Tür, Boden, Teppich – zu eigenen Häusern zusammensetzen. Maus halten + ziehen = viele Blöcke. Tür/Boden/Teppich sind begehbar.
- 🏠 **Häuser betreten**: vor Hütte, Haus, Chalet, Hotel, Schloss … E oder Leertaste → drinnen mit B einrichten (Stuhl, Tisch, Regal, Bett, Sofa, Pflanze, Bild, Laterne, Wanduhr, Badewanne, Klavier). Abreissen gibt auch die Möbel zurück.
- Wiese 3× hacken → kleines Erdloch mit ein paar Rohstoffen. Es wächst nach 3 Minuten wieder zu.
- Minen nah an Flüssen laufen mit Wasser voll → an der Pumpe ⛽ abpumpen (nass kann man nicht hacken).
- Bäume wachsen nach (Stumpf → Setzling → Baum) und breiten sich langsam aus.
- 15 Aufgaben führen durchs Spiel; das Cockpit zeigt, welcher Rohstoff am meisten fehlt und in welcher Mine er steckt.
- Neue Rohstoffe: Eintrag in `RAW` und in `POOLS` (Region) in `game.js`.

## Online stellen

### 1. Spiel auf GitHub Pages
```sh
git init && git add index.html game.js README.md check.js worker && git commit -m "LorenzMinen"
gh repo create lorenzminen --public --source . --push
gh api -X POST repos/{owner}/lorenzminen/pages -f "source[branch]=main" -f "source[path]=/"
```
Danach läuft es unter `https://DEINNAME.github.io/lorenzminen/`.
Ohne Schritt 2 werden Spielstände nur im jeweiligen Browser gespeichert (Profil-Liste pro Gerät).

### 2. Konten & Spielstände in der Cloud (Cloudflare Worker + KV, Gratis-Plan reicht)
```sh
cd worker
npx wrangler login
npx wrangler kv namespace create LORENZMINEN   # ausgegebene id in wrangler.toml eintragen
# in wrangler.toml ALLOWED_ORIGIN auf "https://DEINNAME.github.io" setzen
npx wrangler deploy
```
Die ausgegebene Worker-URL in `index.html` bei `window.MINEN_API = '...'` eintragen, committen, pushen.
Dann kann sich ein Kind auf jedem Gerät mit Name + Bild-Code anmelden.

Alternativ kann das Spiel selbst auch auf Cloudflare Pages laufen: `npx wrangler pages deploy . --project-name lorenzminen` (im Hauptordner).

## Sicherheit (bewusst einfach gehalten)
- Der Code besteht aus 4 von 9 Bildern (6561 Möglichkeiten). Das ist ein Kinder-Schloss, kein Tresor:
  der Server speichert nur einen PBKDF2-Hash und sperrt nach 8 Fehlversuchen 15 Minuten.
- Lokal (ohne Worker) liegt der Spielstand lesbar im `localStorage` – der Code trennt nur Geschwister am selben Gerät.
- Keine E-Mail, keine echten Namen nötig.

## Test
```sh
node check.js        # Welt, Minen, Wasser/Pumpe, Rezepte
node check.js map    # zeigt zusätzlich die Schweiz-Karte als Text
```
