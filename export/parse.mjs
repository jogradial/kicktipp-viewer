// Kleine HTML-Helfer ohne Abhängigkeiten; verschachtelte Tabellen bleiben zusammen.
const entities = { amp: '&', nbsp: ' ', quot: '"', apos: "'", lt: '<', gt: '>', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
export const text = s => s.replace(/<[^>]+>/g, '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, key) =>
  key[0] === '#' ? String.fromCodePoint(key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))) : entities[key] ?? all).trim();

export function elements(html, tag) {
  const out = [], re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  let depth = 0, start;
  for (const m of html.matchAll(re)) {
    if (!m[1]) { if (depth++ === 0) start = m.index; }
    else if (--depth === 0) out.push(html.slice(start, m.index + m[0].length));
  }
  return out;
}
export function table(html, id) {
  const start = html.search(new RegExp(`<table\\b[^>]*\\bid="${id}"`));
  if (start < 0) throw new Error(`Kicktipp-Tabelle fehlt: ${id}`);
  return elements(html.slice(start), 'table')[0];
}
const cells = row => elements(row, 'td');
const number = s => Number(text(s).replace(',', '.')) || 0;
const field = (row, cls) => cells(row).find(c => new RegExp(`^<td\\b[^>]*class="[^"]*\\b${cls}\\b`).test(c));
const players = html => elements(table(html, 'ranking'), 'tr').filter(r => /\bdata-teilnehmer-id="/.test(r));
const player = row => ({ id: row.match(/data-teilnehmer-id="([^"]+)"/)[1], name: text(row.match(/class="mg_name">(.*?)<\/div>/s)[1]) });
export function parseStandings(html) {
  return players(html).map(row => ({
    player: player(row).id,
    rank: number(field(row, 'position')),
    matchdayPoints: number(field(row, 'spieltagspunkte')),
    bonus: number(field(row, 'bonus') ?? ''),
    wins: number(field(row, 'siege') ?? ''),
    total: number(field(row, 'gesamtpunkte'))
  }));
}
function parseScore(html) {
  const m = html.match(/kicktipp-heim">(\d+)<.*?kicktipp-gast">(\d+)</s);
  return m ? [Number(m[1]), Number(m[2])] : null;
}
function kickoff(s) {
  const m = text(s).match(/(\d\d)\.(\d\d)\.(\d\d) (\d\d):(\d\d)/);
  return m ? `20${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00` : null;
}
export function parseMatchday(html, matchday) {
  const matches = elements(table(html, 'spielplanSpiele'), 'tr').filter(r => /tippspielId=/.test(r)).map(row => {
    const td = cells(row);
    return { id: row.match(/tippspielId=(\d+)/)[1], matchday, kickoff: kickoff(td[0]), home: text(td[1]), away: text(td[2]), result: parseScore(td[3]), odds: null };
  });
  const tips = [], ps = [];
  for (const row of players(html)) {
    const p = player(row); ps.push(p);
    for (const cell of cells(row)) {
      const idx = cell.match(/^<td\b[^>]*class="[^"]*\bereignis(\d+)\b/);
      if (!idx) continue;
      const m = matches[Number(idx[1])], tip = text(cell.replace(/<sub.*?<\/sub>/gs, '')).match(/^(\d+):(\d+)$/);
      if (!m || !tip) continue;
      const points = cell.match(/<sub class="p">(\d+)<\/sub>/);
      tips.push({ player: p.id, match: m.id, tip: tip.slice(1).map(Number), points: points ? Number(points[1]) : m.result ? 0 : null });
    }
  }
  return { matches, players: ps, tips };
}
export function parseBonus(html) {
  const questions = elements(table(html, 'spielplanFragen'), 'tr').filter(r => /tippfrageId=/.test(r)).map(row => {
    const td = cells(row), results = [...td[3].matchAll(/class="visible-medium-block">(.*?)<\/div>/gs)].map(m => text(m[1])).map(s => s === '---' ? null : s);
    return { id: row.match(/tippfrageId=(\d+)/)[1], deadline: kickoff(td[0]), question: text(td[1]), abbreviation: text(td[2]), results };
  });
  const slots = [...table(html, 'ranking').matchAll(/<th\b[^>]*data-frageid="(\d+)"[^>]*data-frageindex="(\d+)"[^>]*>/g)].map(m => ({ question: m[1], slot: Number(m[2]) }));
  const tips = [], ps = [];
  for (const row of players(html)) {
    const p = player(row); ps.push(p);
    for (const cell of cells(row)) {
      const idx = cell.match(/^<td\b[^>]*class="[^"]*\bereignis(\d+)\b/);
      if (!idx || !slots[Number(idx[1])]) continue;
      const s = slots[Number(idx[1])], answer = text(cell.replace(/<sub.*?<\/sub>/gs, ''));
      // Verborgene oder fehlende Tipps sind keine falschen Antworten.
      if (!answer || /^[-–]+$/.test(answer)) continue;
      const pts = cell.match(/<sub class="p">(\d+)<\/sub>/);
      const q = questions.find(q => q.id === s.question);
      const resolved = q?.results.length > 0 && q.results.every(r => r != null);
      const wrong = /^<td\b[^>]*class="[^"]*\bf\b/.test(cell);
      tips.push({ player: p.id, ...s, answer, points: pts ? Number(pts[1]) : resolved || wrong ? 0 : null });
    }
  }
  return { questions, tips, players: ps };
}
export function parseScoring(html, sourceUrl) {
  const rules = [...html.matchAll(/<h2>Punkteregel:(.*?)<\/h2>(.*?)(?=<h2>|<script|$)/gs)];
  const matchRules = rules.filter(([, , body]) => /Abzug pro Tor/.test(text(body)));
  const bonus = rules.map(([, , body]) => text(body).match(/Punkte pro richtiger Antwort:\s*(\d+)/)).filter(Boolean);
  if (matchRules.length !== 1) return { type: 'unknown', sourceUrl, bonusPerAnswer: bonus.length === 1 ? Number(bonus[0][1]) : null };
  const body = matchRules[0][2];
  const value = label => {
    const row = elements(body, 'tr').find(r => text(cells(r)[0]) === label);
    return row ? number(cells(row)[1]) : null;
  };
  const maximum = value('Punkte'), deduction = value('Abzug pro Tor'), minimum = value('Mindestpunkte');
  if (maximum == null || deduction == null || minimum == null) throw new Error('Unvollständige Torabzugsregel');
  return { type: 'goal-deduction', maximum, deduction, minimum, bonusPerAnswer: bonus.length === 1 ? Number(bonus[0][1]) : null, sourceUrl };
}
