# Market Watchlist

Täglich aktualisierte Watchlist der weltweit größten börsennotierten Unternehmen.

[![Täglicher Screener](https://github.com/TheTechTrooper123/market-watchlist/actions/workflows/screen.yml/badge.svg)](https://github.com/TheTechTrooper123/market-watchlist/actions/workflows/screen.yml)
[![Deployment](https://github.com/TheTechTrooper123/market-watchlist/actions/workflows/deploy.yml/badge.svg)](https://github.com/TheTechTrooper123/market-watchlist/actions/workflows/deploy.yml)

**Live:** https://market-watchlist.ddnsfree.com
**Vercel-Adresse:** https://market-watchlist-beryl.vercel.app

Jeden Handelstag liest der Screener **34 Börsen** aus und behält alle Unternehmen ab
**50 Mrd. USD** Marktkapitalisierung. Voraussetzung sind eine Notierung an der
Heimatbörse, reine Stammaktien und mindestens zehn Jahre Kurshistorie — das ergibt
**rund 400 Gesellschaften** aus 27 Ländern.

## Inhalt

- [Was die Seite zeigt](#was-die-seite-zeigt)
- [Kriterien](#kriterien)
- [Heimatbörse, Stammaktien, Dubletten](#heimatbörse-stammaktien-dubletten)
- [Architektur](#architektur)
- [Automatisierung](#automatisierung)
- [Fehlermeldungen](#fehlermeldungen)
- [Domain und Hosting](#domain-und-hosting)
- [Lokal starten](#lokal-starten)
- [Konfiguration](#konfiguration)
- [Datenformat](#datenformat)
- [Aktueller Datenstand](#aktueller-datenstand)
- [Datenquelle, Grenzen, Rechtliches](#datenquelle-grenzen-rechtliches)
- [Fehlerbehebung](#fehlerbehebung)

## Was die Seite zeigt

| Ansicht | Inhalt |
| --- | --- |
| Startseite `/` | „Today's Discounts“ des externen Stock Screeners, Kennzahlen (Unternehmen, Börsen, Länder), vollständige Tabelle mit Suche, Filter nach Land/Börse/Sektor, Sortierung nach Marktkapitalisierung, Kurs, Tagesänderung, Historie und Rang, Sparkline je Zeile |
| Detailseite `/u/<symbol>` | Kennzahlen (Marktkapitalisierung, Kurs, erste Notierung, Kurshistorie, Börse, Land, Sektor, Branche, Rang, 10-Jahres-Entwicklung) und Kursverlauf als interaktives Chart (Monats-, Wochen- oder Tageskerzen, alternativ Fläche) |

Die Oberfläche ist deutsch, Preise erscheinen in der jeweiligen Landeswährung,
Marktkapitalisierungen immer in USD. Beide Seiten werden statisch vorgerendert und
alle 15 Minuten revalidiert.

**Today's Discounts:** Ganz oben lädt die Startseite die Treffer des externen
[Stock Screeners](https://stock-screener.avramovioan.workers.dev/) über dessen
öffentlichen, schreibgeschützten Supabase-Endpunkt. Angezeigt werden Kurs,
−3-/−4-Linie, Abstand, Einstufung und Link zur Analyse; die Seite revalidiert alle
15 Minuten. Ist die Quelle nicht erreichbar, wird der Block ausgeblendet, ohne die
übrige Seite zu stören.

**Veraltungshinweis:** Ist der Datenstand älter als zwei Handelstage, zeigt die
Startseite über dem Hero einen Hinweis mit Datum, Anzahl der Handelstage und einem
Link zu den Workflow-Läufen. Die Prüfung steckt in `lib/freshness.ts`
(`STALE_AFTER_TRADING_DAYS = 2`, gezählt werden Werktage; Börsenfeiertage bleiben
unberücksichtigt).

## Kriterien

| Regel | Umsetzung |
| --- | --- |
| Marktkapitalisierung ≥ 50 Mrd. USD | Marktkapitalisierung je Notierung, mit tagesaktuellem Wechselkurs in USD umgerechnet |
| ~25 Börsen | 34 Cash-Equity-Plätze in Nordamerika, Europa, Asien-Pazifik, Naher Osten, Lateinamerika und Afrika (`VENUES` in `scripts/screen.mjs`) |
| Ein Unternehmen = eine Notierung | Jede Gesellschaft wird an ihrer **Heimatbörse** geführt; Zweitnotierungen (z. B. Apple in Xetra, Toronto oder Mexiko) fallen weg |
| Nur Stammaktien | Hinterlegungsscheine (ADR/ADS/GDR), Fonds, ETFs, Vorzugsaktien, Anleihen und Zertifikate werden aussortiert |
| ≥ 10 Jahre Kurshistorie | Ersthandelsdatum der Notierung muss mindestens zehn Jahre zurückliegen |
| Plausible Kurse | Marktkapitalisierungen über 25 Billionen USD gelten als fehlerhafte Kursdaten und werden verworfen |

## Heimatbörse, Stammaktien, Dubletten

Der Screener zieht je Notierung den **Sitz des Emittenten** (`assetProfile.country`)
und vergleicht ihn mit dem Land der Börse. Eine Notierung zählt nur, wenn ihre Börse
im Heimatmarkt des Emittenten liegt. Damit verschwinden beide Problemfälle
automatisch:

- **Zweitnotierungen** — Apple in Xetra oder Mexiko: Emittent USA, Börse
  Deutschland/Mexiko → verworfen.
- **Hinterlegungsscheine** — `TSM` (NYSE) ist ein ADR, `2330.TW` die Stammaktie;
  `AZN` (NYSE) ist ein ADR, `AZN.L` die Stammaktie. Behalten wird jeweils die
  Heimatbörse.
- **Mehrere Aktiengattungen** (Alphabet A/C, Samsung Stamm/Vorzug, Petrobras ON/PN)
  werden über den normalisierten Firmennamen zu einem Unternehmen zusammengefasst;
  die Stammaktie gewinnt.
- **Sonderfälle mit Sitz außerhalb der ausgelesenen Märkte** (Bermuda, Cayman, Jersey,
  Luxemburg …) werden über eine Heimatmarkt-Gruppe zugeordnet (siehe `HOME_MARKETS`
  in `scripts/screen.mjs`).

## Architektur

```
app/
  page.tsx            Startseite: Kennzahlen, Hero, Tabelle
  u/[symbol]/page.tsx Detailseite, statisch vorgerendert für alle Symbole
  api/series/[symbol]/route.ts Wochenkerzen (10 J.) und Tageskerzen (1 J.) auf Abruf
  not-found.tsx       Deutsche 404-Seite
  layout.tsx, globals.css
components/
  Discounts.tsx       Heutige Discounts des externen Stock Screeners
  Watchlist.tsx       Container: hält Filter- und Sortierzustand
  WatchlistToolbar.tsx Suche, Filter, Trefferzähler
  WatchlistTable.tsx  Tabelle mit sortierbaren Spalten
  Sparkline.tsx       Trendlinie je Tabellenzeile
  PriceChart.tsx      Chart: Monats-/Wochen-/Tageskerzen oder Fläche, feine Reihen auf Abruf
  Hero.tsx, SummaryStats.tsx, StaleNotice.tsx, CompanyFacts.tsx, Topbar.tsx
lib/
  data.ts             Momentaufnahme und Kursreihen laden (ISR, Fallback: gebündelte JSON)
  watchlist.ts        Reine Filter- und Sortierlogik der Tabelle
  companyView.ts      Kennzahlen der Detailseite
  freshness.ts        Alter der Daten in Handelstagen
  format.ts           Zahlen-, Kurs- und Datumsformatierung (de-DE)
  discounts.ts        Abruf der Discounts über den öffentlichen Lese-Endpunkt
  site.ts             Links, Datenendpunkt, Revalidierungsintervall
  types.ts            Typen für Snapshot und Kursreihen
scripts/
  screen.mjs          Einstiegspunkt des Screeners
  check-data.mjs      Prüft Snapshot und Kursreihen vor dem Commit
  lib/config.mjs      Schwellen, Börsen, Heimatmärkte, Ausgabepfade
  lib/yahoo.mjs       Yahoo-Client: Cookie/Crumb, Retries, vier Endpunkte
  lib/screener.mjs    Pipeline: einlesen, filtern, Heimatbörse, Historie, schreiben
  lib/shares.mjs      Stammaktien- und Namensregeln
  lib/currency.mjs    Währungsumrechnung
  lib/concurrency.mjs Begrenzte Parallelität
data/
  watchlist.json      Momentaufnahme (Unternehmen, Kennzahlen, Statistik)
  history.json        Monatsreihen der letzten zehn Jahre je Symbol
.github/workflows/
  screen.yml          Cron: werktags 22:30 UTC
  deploy.yml          Manuelles Fallback-Deployment
```

**Leitlinien**

Reine Logik (Filtern, Sortieren, Kennzahlen, Formatierung) liegt in `lib/` und ist ohne
React nutzbar; Komponenten rendern nur. Der Screener ist in `scripts/lib/` nach Aufgaben
getrennt, alle Schwellen, Börsen und Heimatmärkte stehen in `scripts/lib/config.mjs`.
Fehler werden an einer Stelle behandelt (Chart-Abrufe, Profil-Abrufe, Schreiben),
Bezeichner sind sprechend und Funktionen bleiben kurz.

**Datenfluss**

1. `screen.yml` startet `node scripts/screen.mjs` (rund 50 s, ~3.000 Requests gegen
   Yahoo Finance), prüft die Ergebnisgröße und committet `data/` zurück ins Repo.
2. Die Seite liest `data/watchlist.json` und `data/history.json` zur **Laufzeit** über
   `raw.githubusercontent.com` (`lib/data.ts`, Revalidierung alle 900 s). Neue Daten
   erscheinen dadurch ohne Deployment. Schlägt der Abruf fehl, greift die im Build
   gebündelte Kopie.
3. Code-Änderungen auf `main` deployt Vercel selbst über die Git-Integration des
   Projekts; `deploy.yml` bleibt als manuell auslösbare Rückfallebene.

Es gibt keine Datenbank und keinen API-Key für die Kursdaten.

## Automatisierung

### Täglicher Screener — `screen.yml`

- **Zeitplan:** `30 22 * * 1-5` — werktags 22:30 UTC, also nach Handelsschluss in New
  York (21:00 UTC). GitHub kann geplante Läufe bei hoher Last um einige Minuten
  verzögern und führt Zeitpläne nur vom Default-Branch `main` aus.
- **Manuell:** Actions → „Täglicher Screener“ → *Run workflow* oder
  `gh workflow run screen.yml`.
- **Plausibilitätsprüfung:** Der Lauf schlägt fehl, wenn weniger als 300 Unternehmen
  oder weniger als 300 Kursreihen entstehen — das ist das typische Symptom, wenn
  Yahoo Finance sein Antwortformat ändert oder drosselt. In diesem Fall wird nichts
  committet und die Seite behält den letzten guten Stand.
- **Abbruch nach 20 Minuten** (`timeout-minutes`), damit ein hängender Lauf nicht
  unbemerkt weiterläuft.
- **Zusammenfassung:** Unternehmen, Kursreihen und Erzeugungszeitpunkt stehen im
  Job-Summary des Laufs.

### Deployment

- **Primär: Vercel-Git-Integration.** Das Projekt `market-watchlist` im Team `till12`
  ist mit dem GitHub-Repository verbunden (Vercel-GitHub-App auf dem Konto
  `TheTechTrooper123`). Jeder Push auf `main` erzeugt ein Produktions-Deployment;
  Ergebnis und Build-Log stehen im Vercel-Dashboard und als Check-Run am Commit.
- **Fallback: `deploy.yml`** — nur noch manuell (`gh workflow run deploy.yml`), etwa
  wenn die Git-Integration klemmt. Ablauf: `npm ci` → `tsc --noEmit` →
  `vercel deploy --prod --yes --archive=tgz` (Tarball-Upload, damit das Datei-Limit
  des Free-Plans nicht greift).
- **Parallele Läufe:** Ein neuer Push bricht einen laufenden Fallback-Deploy ab
  (`concurrency: deploy-production`).

### Benötigte Repository-Secrets

| Secret | Inhalt |
| --- | --- |
| `VERCEL_TOKEN` | Vercel-Zugriffstoken des Kontos `thetechtrooper123` (Team `till12`) |
| `VERCEL_ORG_ID` | Team-ID `team_Zrn2w9pnalIedpzUHaAbAFxG` |
| `VERCEL_PROJECT_ID` | Projekt-ID `prj_5sEUgaAVLtpWxaarAYkW11LyaEUf` |

Setzen mit `gh secret set <NAME>`. Der Screener braucht keine Secrets; er nutzt das
automatische `GITHUB_TOKEN` (`permissions: contents: write`).

## Fehlermeldungen

Beide Workflows melden Fehler als **GitHub-Issue** — GitHub benachrichtigt dich dazu
per E-Mail (Standard-Einstellung „Participating, @mentions and custom“).

| Workflow | Issue-Titel | Wann |
| --- | --- | --- |
| `screen.yml` | `Screener-Lauf fehlgeschlagen` | Screening-Fehler, leere/zu kleine Daten, Push-Fehler, Timeout |
| `deploy.yml` | `Deployment fehlgeschlagen` | Install-, Typecheck-, Build- oder Deploy-Fehler |

Verhalten:

- Das erste Auftreten legt das Issue an, mit Zeitpunkt, Auslöser, Branch, Commit und
  direktem Link zum Lauf.
- Weitere Fehlschläge hängen einen Kommentar an das offene Issue, statt ein neues zu
  erzeugen.
- Der nächste erfolgreiche Lauf kommentiert und **schließt** das Issue automatisch.
- Läufe lassen sich zusätzlich in der Actions-Übersicht und per
  `gh run list --workflow=screen.yml` einsehen.
- Native Vercel-Deployments erzeugen kein Issue: Fehler dort erscheinen als
  fehlgeschlagener Check-Run am Commit und im Vercel-Dashboard.

## Domain und Hosting

- **Domain:** `market-watchlist.ddnsfree.com` (Dynu DDNS, kostenlose Subdomain).
- **DNS:** CNAME auf `cname.vercel-dns.com`, TTL 600 (Apex-Record, kein A-Record).
- **Vercel-Projekt:** `market-watchlist` im Team `till12` (Konto `thetechtrooper123`),
  Domain dort hinterlegt und per Let's-Encrypt-Zertifikat abgesichert; HTTP leitet mit
  308 auf HTTPS um.
- **Vercel-Adresse:** `market-watchlist-beryl.vercel.app`.

Dynu per API (Key aus `dynu_config.json`, Header `API-Key`):

```bash
# Domain anlegen
curl -X POST -H "API-Key: $DYNU_API_KEY" -H "Content-Type: application/json" \
  -d '{"name":"market-watchlist.ddnsfree.com","ipv4Address":"76.76.21.21","ttl":600,"ipv4":true,"ipv6":false}' \
  https://api.dynu.com/v2/dns

# CNAME setzen (nach dem Anlegen ist die Domain-ID bekannt)
curl -X POST -H "API-Key: $DYNU_API_KEY" -H "Content-Type: application/json" \
  -d '{"domainName":"market-watchlist.ddnsfree.com","nodeName":"","recordType":"CNAME","host":"cname.vercel-dns.com","ttl":600,"state":true}' \
  "https://api.dynu.com/v2/dns/<domain-id>/record"

# Domain mit dem Vercel-Projekt verbinden
vercel domains add market-watchlist.ddnsfree.com market-watchlist --force
```

## Lokal starten

```bash
npm install
npm run screen   # Daten neu ziehen (~50 s, ~3.000 Requests gegen Yahoo Finance)
npm run dev      # http://localhost:3000
npm run build    # Produktions-Build (statisch vorgerendert)
```

Voraussetzung: Node.js 22 oder neuer (GitHub Action und Vercel nutzen Node 22).

## Konfiguration

Stellschrauben in `scripts/screen.mjs`:

| Konstante | Bedeutung |
| --- | --- |
| `MIN_MARKET_CAP_USD` | Mindest-Marktkapitalisierung (50 Mrd. USD) |
| `MIN_HISTORY_YEARS` | Mindest-Kurshistorie (10 Jahre) |
| `MAX_PLAUSIBLE_MARKET_CAP_USD` | Obergrenze gegen fehlerhafte Kursdaten (25 Billionen USD) |
| `VENUES` | Ausgelesene Börsen mit Land |
| `HOME_MARKETS` | Zuordnung von Sitzländern ohne eigene Börse zum Heimatmarkt |
| `VENUE_MCAP_CURRENCY` | Börsen, die Marktkapitalisierung in Haupt- und Kurse in Nebeneinheiten melden |

In `lib/site.ts` legt `RAW_DATA_BASE` fest, woher die Laufzeitdaten kommen;
`revalidate: 900` in `app/page.tsx` und `app/u/[symbol]/page.tsx` bestimmt das
Aktualisierungsintervall.

## Datenformat

`data/watchlist.json`

```jsonc
{
  "generatedAt": "2026-11-29T10:16:58.390Z",
  "asOf": "2026-11-29",
  "venues": [{ "code": "NMS", "name": "Nasdaq Global Select", "country": "United States" }],
  "criteria": { "minMarketCapUsd": 50000000000, "minHistoryYears": 10, "venues": 34 },
  "stats": { "companies": 405, "listingsScanned": 7400, "companiesBeforeHistoryFilter": 458, "dropped": {} },
  "companies": [
    {
      "rank": 1, "name": "…", "symbol": "AAPL", "exchangeCode": "NMS",
      "exchange": "Nasdaq Global Select", "country": "United States",
      "sector": "…", "industry": "…", "marketCapUsd": 0, "price": 0,
      "currency": "USD", "changePct": 0, "priceAsOf": "2026-11-27",
      "listingSince": "1980-12-12",
      "yearsHistory": 45.9, "spark": [0]
    }
  ]
}
```

`data/history.json`

```jsonc
{
  "generatedAt": "2026-11-26T20:38:11.052Z",
  "series": { "AAPL": { "t": [1480550400], "o": [0], "h": [0], "l": [0], "c": [0] } }
}
```

`t` sind die Zeitstempel der Monatskerzen (Unix-Sekunden, Monatsanfang UTC), `o`, `h`,
`l` und `c` Eröffnungs-, Höchst-, Tiefst- und Schlusskurs in Börsenwährung. Der
laufende Monat ist zu einer Kerze zusammengefasst.

Wochen- und Tagesansicht liegen bewusst nicht in dieser Datei: Wochenkerzen würden sie
auf rund 16 MB aufblähen. Stattdessen liefert `app/api/series/[symbol]/route.ts` die
feineren Reihen bei Bedarf von Yahoo – zehn Jahre wöchentlich (eine Stunde gecacht)
oder ein Jahr täglich (15 Minuten gecacht). Die Monatsansicht bleibt der sofort
verfügbare Fallback.

## Aktueller Datenstand

Letzter Screener-Lauf: **29. November 2026, 10:16 UTC** (Stand der Kurse: 29. November
2026 — der jüngste Handelstag im Scan, an dem die saudi-arabische Börse bereits wieder
geöffnet hatte).

| Kennzahl | Wert |
| --- | --- |
| Geprüfte Notierungen | 7.400 |
| Über 50 Mrd. USD | 458 Unternehmen |
| Nach Historien- und Heimatbörsenfilter | **405 Unternehmen** |
| Börsen im Scan | 34 (28 Börsenplätze in der Liste vertreten) |
| Länder | 27 |

Aussortiert im letzten Lauf: 5.319 unter 50 Mrd. USD, 336 ohne Kursdaten oder
Marktwert, 255 keine Stammaktie (Fonds, Vorzüge, Anleihen, ADR), 53 unter zehn Jahren
Historie, 25 nur Zweitnotierung oder Hinterlegungsschein, 2 unplausible Kursdaten.
Die Zahlen schwanken mit jedem Lauf um einige Unternehmen; die tagesaktuellen Werte
stehen auf der Startseite.

## Datenquelle, Grenzen, Rechtliches

- **Quelle:** Yahoo Finance über inoffizielle JSON-Endpunkte
  (`screener`, `quoteSummary`, `chart`, FX-Kurse), ohne API-Key.
- **Grenzen:** Die Endpunkte sind nicht dokumentiert und können sich ändern; es gibt
  keine Garantie auf Vollständigkeit oder Richtigkeit. Der Screener läuft deshalb mit
  Plausibilitätsprüfung, Zeitlimit und Fehlermeldung. Kennzahlen sind Momentaufnahmen
  des letzten Handelstags.
- **Historie:** Monatskerzen (Open/High/Low/Close) der letzten zehn Jahre, keine
  Dividenden- oder Splittanpassung über Yahoo hinaus. Wochen- (zehn Jahre) und
  Tagesansicht (ein Jahr) werden live über die API-Route geladen und sind ohne
  Verbindung zu Yahoo nicht verfügbar.
- **Keine Anlageberatung.** Alle Angaben ohne Gewähr; Nutzung auf eigene Gefahr.

## Fehlerbehebung

| Symptom | Ursache und Lösung |
| --- | --- |
| Seite zeigt alte Zahlen | ISR-Cache (900 s) abwarten oder Deployment neu auslösen; Datenstand steht in der Kopfzeile |
| Issue „Screener-Lauf fehlgeschlagen“ | Lauf öffnen, fehlgeschlagenen Schritt prüfen; häufig Yahoo-Drosselung → einfach neu starten (`gh workflow run screen.yml`) |
| Screener meldet „Nur … Unternehmen“ | Yahoo-Antwortformat geändert oder Rate-Limit; `scripts/screen.mjs` lokal mit `npm run screen` prüfen |
| Domain zeigt 404 oder Zertifikatsfehler | `dig +short market-watchlist.ddnsfree.com CNAME` muss `cname.vercel-dns.com.` liefern; sonst CNAME bei Dynu prüfen und `vercel domains verify market-watchlist.ddnsfree.com` ausführen |
| Deploy schlägt fehl | Issue „Deployment fehlgeschlagen“ mit Lauf-Link; Typecheck lokal mit `npx tsc --noEmit` reproduzieren |
| Deploy meldet `Too many requests … api-upload-free` | Vercel-Free-Plan: mehr als 5.000 hochgeladene Dateien in 24 Stunden. Der Workflow lädt deshalb ein tgz-Archiv; bei vielen Deploys hilft nur Abwarten bis zum Ablauf des Fensters |
| `vercel git connect` scheitert | Die Vercel-GitHub-App muss auf dem GitHub-Konto `TheTechTrooper123` installiert sein (nicht auf einem anderen Konto); sonst Deploy über `deploy.yml` |

## Lizenz

Kein Lizenzfile — privates Projekt. Die Kursdaten gehören Yahoo Finance bzw. den
jeweiligen Börsen; Weiterverwendung dortiger Daten richtet sich nach deren
Bedingungen.
