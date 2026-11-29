// Lokale Echtdaten bleiben in data/. Keine Namen oder Tipps im Testbericht.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DATA_FILE, USER_AGENT, pause } from '../export/config.mjs';
import { buildStandings, scoreTip, whatIf } from '../public/model.mjs';
const data = JSON.parse(await readFile(DATA_FILE, 'utf8'));
const sc = buildStandings(data), byMatch = new Map(data.matches.map(m => [m.id, m]));
let checkedTips = 0, checkedRows = 0;
assert.equal(data.scoring?.type, 'goal-deduction', 'Torabzugsregel für diese Validierung erforderlich');
for (const tip of data.tips) {
  const result = byMatch.get(tip.match)?.result;
  if (!result) continue;
  assert.equal(scoreTip(tip.tip, result, data.scoring), tip.points, 'Spielpunkte weichen von der Regel ab');
  checkedTips++;
}
for (const [i, day] of sc.playedDays.entries()) {
  const snapshot = data.standings.find(s => s.matchday === day);
  assert.equal(snapshot.players.length, data.players.length);
  for (const p of snapshot.players) {
    assert.equal(sc.per.get(p.player)[i], p.matchdayPoints, `Spieltagspunkte stimmen nicht: ${day}`);
    assert.equal(sc.cum.get(p.player)[i], p.total, `Gesamtpunkte stimmen nicht: ${day}`);
    assert.equal(sc.rank.get(p.player)[i], p.rank, `Rang stimmt nicht: ${day}`);
    checkedRows++;
  }
  // „Was wäre wenn“ mit offizieller Wertung muss Kicktipps Tabelle reproduzieren (Tagessiege selbst berechnet)
  const alt = new Map(whatIf(data, { to: day }).rows.map(r => [r.id, r]));
  for (const p of snapshot.players) {
    assert.equal(alt.get(p.player).total, p.total, `Was-wäre-wenn-Punkte stimmen nicht: ${day}`);
    assert.equal(alt.get(p.player).rank, p.rank, `Was-wäre-wenn-Rang stimmt nicht: ${day}`);
  }
}
const last = data.standings.find(s => s.matchday === sc.playedDays.at(-1));
for (const p of last.players) {
  const sum = data.bonus.tips.filter(t => t.player === p.player).reduce((a, t) => a + (t.points ?? 0), 0);
  assert.equal(sum, p.bonus, 'Bonusantworten stimmen nicht mit Bonusgesamtwert überein');
}
// Frische Gegenprobe aus der Quelle, unabhängig vom Import-Parser.
await pause();
const res = await fetch(`https://www.kicktipp.de/${data.slug}/tippuebersicht`, { headers: { 'user-agent': USER_AGENT } });
assert.ok(res.ok);
const html = await res.text();
const plainNumber = s => Number(s.replace(/<[^>]*>/g, '').trim().replace(',', '.')) || 0;
let freshRows = 0;
for (const [, id, row] of html.matchAll(/<tr[^>]*data-teilnehmer-id="(\d+)"[^>]*>(.*?)<\/tr>/gs)) {
  const value = cls => plainNumber(row.match(new RegExp(`<td class="${cls}[^"]*">(.*?)<\\/td>`, 's'))?.[1] ?? '');
  assert.equal(sc.cum.get(id)?.at(-1), value('gesamtpunkte'), 'Quelle hat sich geändert: Export erneut ausführen');
  assert.equal(sc.wins.get(id)?.at(-1), value('siege'), 'Tagessiege stimmen nicht mit der frischen Quelle überein');
  assert.equal(sc.rank.get(id)?.at(-1), value('position'), 'Rang stimmt nicht mit der frischen Quelle überein');
  freshRows++;
}
assert.equal(freshRows, data.players.length);
console.log(JSON.stringify({ checkedTips, historicalRows: checkedRows, freshLeaderboardRows: freshRows, bonusQuestions: data.bonus.questions.length, bonusAnswers: data.bonus.tips.length, mismatches: 0 }));
