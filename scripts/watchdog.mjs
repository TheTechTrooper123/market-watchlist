#!/usr/bin/env node
/**
 * Watchdog für den täglichen Screener.
 *
 * Meldet sich, wenn die Momentaufnahme seit mehr als `STALE_HOURS` Stunden
 * nicht erneuert wurde und in dieser Zeit ein reguläres Abendfenster
 * (Mo–Fr 22:30 UTC) verstrichen ist. Ohne diese Bedingung schlüge der
 * Watchdog jedes Wochenende an, obwohl zwischen Freitagabend und
 * Montagabend kein Lauf erwartet wird.
 *
 * Aufruf: `node scripts/watchdog.mjs [--now 2026-12-01T05:00:00Z]`
 * Die Ausgabe für GitHub Actions landet in `$GITHUB_OUTPUT` und
 * `$GITHUB_STEP_SUMMARY`; lokal genügt die Konsolenausgabe.
 */

import { appendFile, readFile } from "node:fs/promises";

/** Ab so vielen Stunden ohne neuen Datenstand gilt der Screener als überfällig. */
export const STALE_HOURS = 36;

/** Reguläres Abendfenster: 22:30 UTC, Montag bis Freitag. */
const WINDOW_HOUR = 22;
const WINDOW_MINUTE = 30;

/**
 * Nach so vielen Stunden gilt ein Abendfenster als verpasst. GitHub startet
 * geplante Läufe oft mit Verzögerung; ohne Karenz würde der Watchdog
 * unmittelbar nach dem Start des Abendlaufs anschlagen.
 */
const WINDOW_GRACE_HOURS = 6;

const HOUR_MS = 60 * 60 * 1000;

/** Jüngstes Abendfenster, das mindestens `graceHours` vor `now` liegt. */
export function lastWindow(now, graceHours = WINDOW_GRACE_HOURS) {
  const limit = now.getTime() - graceHours * HOUR_MS;
  for (let daysAgo = 0; daysAgo < 8; daysAgo += 1) {
    const candidate = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - daysAgo,
        WINDOW_HOUR,
        WINDOW_MINUTE,
      ),
    );
    const weekday = candidate.getUTCDay();
    if (weekday >= 1 && weekday <= 5 && candidate.getTime() <= limit) return candidate;
  }
  return null;
}

/** Bewertet einen Datenstand zum Zeitpunkt `now`. */
export function assess({ generatedAt, now, staleHours = STALE_HOURS }) {
  const generated = generatedAt ? new Date(generatedAt) : null;
  const valid = generated !== null && !Number.isNaN(generated.valueOf());
  const ageHours = valid ? (now.getTime() - generated.getTime()) / HOUR_MS : Infinity;
  const window = lastWindow(now);
  // Liegt der Datenstand vor dem letzten Abendfenster, ist ein Lauf ausgefallen.
  const missedWindow = window !== null && (!valid || generated.getTime() < window.getTime());
  return {
    generated: valid ? generated.toISOString() : null,
    ageHours,
    window: window ? window.toISOString() : null,
    stale: missedWindow && ageHours > staleHours,
  };
}

async function readGeneratedAt() {
  try {
    const snapshot = JSON.parse(await readFile("data/watchlist.json", "utf8"));
    return typeof snapshot.generatedAt === "string" ? snapshot.generatedAt : null;
  } catch (error) {
    console.error(`Momentaufnahme nicht lesbar: ${error.message}`);
    return null;
  }
}

async function main() {
  const index = process.argv.indexOf("--now");
  const now = index > -1 ? new Date(process.argv[index + 1]) : new Date();
  if (Number.isNaN(now.valueOf())) {
    console.error("Ungültiger Zeitpunkt für --now.");
    process.exit(1);
  }

  const result = assess({ generatedAt: await readGeneratedAt(), now });
  const age = Number.isFinite(result.ageHours)
    ? `${Math.round(result.ageHours)} Stunden`
    : "unbekannt";

  console.log(`Datenstand: ${result.generated ?? "unbekannt"} (Alter: ${age})`);
  console.log(`Letztes Abendfenster: ${result.window ?? "unbekannt"}`);
  console.log(
    result.stale
      ? `Überfällig — länger als ${STALE_HOURS} Stunden ohne neuen Datenstand.`
      : "Aktuell — kein Issue nötig.",
  );

  const outputs = {
    stale: String(result.stale),
    generated: result.generated ?? "unbekannt",
    age: Number.isFinite(result.ageHours) ? String(Math.round(result.ageHours)) : "unbekannt",
    window: result.window ?? "unbekannt",
  };
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(
      process.env.GITHUB_OUTPUT,
      Object.entries(outputs)
        .map(([key, value]) => `${key}=${value}\n`)
        .join(""),
    );
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      [
        "### Screener-Watchdog",
        "",
        "| Kennzahl | Wert |",
        "| --- | --- |",
        `| Datenstand | \`${outputs.generated}\` |`,
        `| Alter | ${age} |`,
        `| Letztes Abendfenster | \`${outputs.window}\` |`,
        `| Überfällig | ${result.stale ? "ja" : "nein"} |`,
        "",
      ].join("\n"),
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
