// Ergänzt fehlende Quoten bereits gespielter Spiele aus einer CSV von football-data.co.uk in odds.json.
// Kicktipp zeigt Buchmacherquoten nur für die letzten und nächsten Spieltage; ältere Lücken lassen sich so füllen.
// Vorhandene Einträge (von Kicktipp) werden nie überschrieben. Ergebnis muss übereinstimmen, sonst Abbruch.
// Aufruf: node export/import-odds-csv.mjs https://www.football-data.co.uk/mmz4281/2627/D1.csv   (oder lokaler Pfad)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DATA_DIR, DATA_FILE, ODDS_FILE, USER_AGENT } from './config.mjs';
import { parseFootballData } from './odds-csv.mjs';

const src = process.argv[2];
if (!src) { console.error('FEHLER: CSV-URL oder -Pfad angeben'); process.exit(1); }
let csv;
if (/^https?:/.test(src)) {
  const res = await fetch(src, { headers: { 'user-agent': USER_AGENT } });
  if (!res.ok) throw new Error(`CSV-Abruf fehlgeschlagen: HTTP ${res.status}`);
  csv = await res.text();
} else csv = await readFile(src, 'utf8');
const rows = parseFootballData(csv);
const { matches } = JSON.parse(await readFile(DATA_FILE, 'utf8'));
let odds = [];
try { odds = JSON.parse(await readFile(ODDS_FILE, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
const key = o => `${o.matchday}|${o.home}|${o.away}`;
const have = new Set(odds.map(key));
let added = 0, skipped = 0;
for (const r of rows) {
  const m = matches.find(m => m.home === r.home && m.away === r.away);
  if (!m?.result) continue;
  if (m.result[0] !== r.goals[0] || m.result[1] !== r.goals[1]) throw new Error(`Ergebnis passt nicht: ${r.home} – ${r.away}`);
  if (have.has(key(m))) { skipped++; continue; }
  odds.push({ matchday: m.matchday, home: m.home, away: m.away, h: r.h, d: r.d, a: r.a, source: `football-data.co.uk (${r.kind})` });
  have.add(key(m));
  added++;
}
odds.sort((a, b) => a.matchday - b.matchday);
await mkdir(DATA_DIR, { recursive: true });
await writeFile(ODDS_FILE, JSON.stringify(odds, null, 1));
console.error(`OK: ${added} Spiele ergänzt, ${skipped} hatten schon Quoten, ${odds.length} Spiele mit Quoten in ${ODDS_FILE}`);
