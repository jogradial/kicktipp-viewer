// Liest die öffentliche Tippübersicht der Kicktipp-Runde und schreibt data.json ins Datenverzeichnis.
// Aufruf: node export/export.mjs [slug]   (sonst KICKTIPP_SLUG)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DATA_DIR, DATA_FILE, ODDS_FILE, USER_AGENT, pause, slug } from './config.mjs';
import { parseMatchday, parseBonus, parseScoring, parseStandings, text } from './parse.mjs';

const SLUG = slug();
const BASE = `https://www.kicktipp.de/${SLUG}`;

const get = async url => {
  await pause();
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
};

const first = await get(`${BASE}/tippuebersicht`);
const season = first.match(/tippsaisonId=(\d+)/)[1];
const days = Math.max(...[...first.matchAll(/spieltagIndex=(\d+)/g)].map(m => Number(m[1])));
const title = text(first.match(/<title>(.*?)<\/title>/s)[1]).split(' - ')[0];

const out = { title, slug: SLUG, fetchedAt: new Date().toISOString(), players: [], matches: [], tips: [], standings: [], bonus: { questions: [], tips: [] } };
const seen = new Map();
for (let d = 1; d <= days; d++) {
  const html = await get(`${BASE}/tippuebersicht?tippsaisonId=${season}&spieltagIndex=${d}`);
  const r = parseMatchday(html, d);
  r.players.forEach(p => seen.set(p.id, p));
  out.matches.push(...r.matches);
  out.tips.push(...r.tips);
  out.standings.push({ matchday: d, players: parseStandings(html) });
  process.stderr.write(`Spieltag ${d}/${days}: ${r.matches.length} Spiele, ${r.tips.length} Tipps\n`);
}
if (/bonus=true/.test(first)) {
  const bonus = parseBonus(await get(`${BASE}/tippuebersicht?tippsaisonId=${season}&spieltagIndex=0&bonus=true`));
  bonus.players.forEach(p => seen.set(p.id, p));
  out.bonus = { questions: bonus.questions, tips: bonus.tips };
  console.error(`Bonus: ${bonus.questions.length} Fragen, ${bonus.tips.length} sichtbare Antworten`);
}
out.scoring = parseScoring(await get(`${BASE}/spielregeln?tippsaisonId=${season}`), `${BASE}/spielregeln`);
out.players = [...seen.values()];

// Optional: Quoten aus odds.json (erzeugt von fetch-odds.mjs, odds-snippet.js oder import-odds-csv.mjs) anhand Spieltag + Teams zuordnen
try {
  const odds = JSON.parse(await readFile(ODDS_FILE, 'utf8'));
  const byKey = new Map(odds.map(o => [`${o.matchday}|${o.home}|${o.away}`, { h: o.h, d: o.d, a: o.a, ...(o.source && { source: o.source }) }]));
  let hit = 0;
  for (const m of out.matches) {
    m.odds = byKey.get(`${m.matchday}|${m.home}|${m.away}`) ?? null;
    if (m.odds) hit++;
  }
  console.error(`Quoten: ${hit}/${out.matches.length} Spiele zugeordnet`);
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  console.error(`Keine ${ODDS_FILE} gefunden, Quoten bleiben leer`);
}
await mkdir(DATA_DIR, { recursive: true });
await writeFile(DATA_FILE, JSON.stringify(out));
console.error(`OK: ${out.players.length} Spieler, ${out.matches.length} Spiele, ${out.tips.length} Tipps`);
