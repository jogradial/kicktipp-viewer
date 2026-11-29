import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { category, scoreTip, buildStandings, whatIf } from '../public/model.mjs';
import { parseBonus, parseMatchday, parseScoring, parseStandings, text } from '../export/parse.mjs';
import { parseOdds } from '../export/odds-parse.mjs';
import { parseFootballData } from '../export/odds-csv.mjs';

const scoring = { type: 'goal-deduction', maximum: 10, minimum: 4, deduction: 1 };
test('Torabzug: exakt, Tendenz, Heim/Gast-Abweichung, Remis und Mindestpunkte', () => {
  // Erwartungen aus der Regel: beide Torabweichungen zählen, nicht nur die Tordifferenz.
  for (const [tip, result, points] of [
    [[2, 1], [2, 1], 10], [[1, 0], [2, 1], 8], [[3, 2], [4, 0], 7],
    [[0, 0], [2, 2], 6], [[5, 4], [1, 0], 4], [[1, 2], [2, 1], 0],
    [[1, 1], [2, 1], 0], [[0, 2], [0, 1], 9], [[9, 9], [0, 0], 4]
  ]) assert.equal(scoreTip(tip, result, scoring), points);
  assert.equal(scoreTip([1, 0], null, scoring), null);
  assert.equal(scoreTip([1, 0], [1, 0], { type: 'unknown' }), null);
  assert.equal(category([1, 0], [2, 1]), 'diff');
  assert.equal(category([0, 0], [1, 1]), 'tend');
});

const ruleHTML = '<h2>Punkteregel: 4 - 10 Punkte</h2><table><tr><td><b>Punkte</b></td><td>10</td></tr><tr><td>Abzug pro Tor</td><td>1</td></tr><tr><td>Mindestpunkte</td><td>4</td></tr></table><h2>Punkteregel: 10 Punkte</h2><p>Punkte pro richtiger Antwort: 10</p>';
test('Spielregeln werden aus der Quelle gelesen, nicht aus häufigsten Spielpunkten geraten', () => {
  assert.deepEqual(parseScoring(ruleHTML, 'rules'), { ...scoring, bonusPerAnswer: 10, sourceUrl: 'rules' });
  assert.equal(parseScoring('<h2>Unbekannte Regel</h2>', 'rules').type, 'unknown');
});
const cell = (i, s, cls = '') => `<td class="nw ereignis ereignis${i} ${cls}">${s}</td>`;
const row = (id, content) => `<tr data-teilnehmer-id="${id}"><td class="position"><div>1.</div></td><td><div class="mg_name">Spieler ${id}</div></td>${content}<td class="spieltagspunkte">10</td><td class="bonus">10</td><td class="siege">0,50</td><td class="gesamtpunkte">30</td></tr>`;
const result = s => `<tr><td><div class="visible-medium-block">${s}</div><div class="visible-small-block">ABC</div></td></tr>`;
const bonusHTML = `<table id="spielplanFragen"><tr data-url="?tippfrageId=1"><td>28.08.26 20:30</td><td>Welche Teams?</td><td>Top</td><td><table>${result('Team &Auml;')}${result('---')}</table></td></tr><tr data-url="?tippfrageId=2"><td>28.08.26 20:30</td><td>Wer gewinnt?</td><td>Win</td><td><table>${result('Team B')}</table></td></tr></table><table id="ranking"><tr><th data-frageid="1" data-frageindex="0"></th><th data-frageid="1" data-frageindex="1"></th><th data-frageid="2" data-frageindex="0"></th></tr>${row('a', cell(0, 'ABC<sub class="p">10</sub>') + cell(1, 'DEF') + cell(2, 'XYZ', 'f'))}${row('b', cell(0, '---') + cell(1, '') + cell(2, ''))}</table>`;
test('Bonus: mehrere Antwortslots, verschachtelte Tabellen und offene Ergebnisse', () => {
  const b = parseBonus(bonusHTML);
  assert.equal(b.questions.length, 2);
  assert.deepEqual(b.questions[0].results, ['Team Ä', null]);
  assert.equal(b.questions[0].deadline, '2026-08-28T20:30:00');
  assert.deepEqual(b.tips.map(t => [t.question, t.slot, t.points]), [['1', 0, 10], ['1', 1, null], ['2', 0, 0]]);
  assert.equal(b.players.length, 2);
  assert.equal(text('M&ouml;nchengladbach &#x26; &#38;'), 'Mönchengladbach & &');
});
test('Offizielle Tabellen lesen Bonus, anteilige Siege und Rang getrennt', () => {
  assert.deepEqual(parseStandings(bonusHTML)[0], { player: 'a', rank: 1, matchdayPoints: 10, bonus: 10, wins: .5, total: 30 });
});
test('Spieltage bleiben getrennt von Bonus; fehlende Tipps erzeugen keine Null-Tipps', () => {
  const html = `<table id="spielplanSpiele"><tr data-url="?tippspielId=8"><td>28.08.26 20:30</td><td>Heim</td><td>Gast</td><td><span class="kicktipp-heim">2</span><span class="kicktipp-gast">1</span></td></tr></table><table id="ranking">${row('a', cell(0, '1:0<sub class="p">8</sub>'))}${row('b', cell(0, '---'))}</table>`;
  const d = parseMatchday(html, 1);
  assert.equal(d.matches.length, 1); assert.equal(d.tips.length, 1);
  assert.deepEqual(d.tips[0], { player: 'a', match: '8', tip: [1, 0], points: 8 });
});
const data = () => ({
  players: ['a', 'b', 'c', 'd'].map(id => ({ id, name: id })),
  matches: [{ id: '1', matchday: 1, result: [1, 0] }, { id: '2', matchday: 2, result: [1, 0] }, { id: '3', matchday: 2, result: null }],
  tips: [{ player: 'a', match: '1', points: 10 }, { player: 'b', match: '1', points: 10 }, { player: 'a', match: '2', points: 4 }],
});
test('Geteilte Siege zählen anteilig, vorläufige Spieltage zählen nicht als Sieg', () => {
  const s = buildStandings(data());
  assert.deepEqual(s.wins.get('a'), [.5, .5]);
  assert.deepEqual(s.wins.get('b'), [.5, .5]);
  assert.deepEqual(s.rank.get('c'), [3, 3]);
  assert.deepEqual(s.rank.get('d'), [3, 3]);
});
test('Bonus verändert Gesamtpunkte und Rang, niemals Spielpunkte oder Siege', () => {
  const d = data(), snapshot = (bonus, wins) => d.players.map(p => ({ player: p.id, bonus: p.id === 'b' ? bonus : 0, wins: p.id === 'a' || p.id === 'b' ? wins : 0 }));
  d.standings = [{ matchday: 1, players: snapshot(0, .5) }, { matchday: 2, players: snapshot(10, .5) }];
  const s = buildStandings(d);
  assert.deepEqual(s.per.get('b'), [10, 0]);
  assert.deepEqual(s.cum.get('b'), [10, 20]);
  assert.equal(s.bonus.get('b'), 10);
  assert.deepEqual(s.wins.get('b'), [.5, .5]);
  assert.equal(s.rank.get('b').at(-1), 1);
});
test('Legacy-Demo ohne Bonus oder Regelmetadaten bleibt kompatibel', async () => {
  const d = JSON.parse(await readFile(new URL('../demo/data.json', import.meta.url), 'utf8'));
  const s = buildStandings(d);
  for (const p of d.players) {
    assert.equal(s.cum.get(p.id).at(-1), d.tips.filter(t => t.player === p.id).reduce((a, t) => a + (t.points ?? 0), 0));
    assert.equal(s.bonus.get(p.id), 0);
  }
});

const oddsRow = (home, away, h, d, a, tag = 'a', cls = q => `quote quote-${q}`) => `<tr><td class="nw kicktipp-time">04.12.26 20:30</td><td class="nw">${home}</td><td class="nw">${away}</td><td></td><td class="nw quoten"><div class="tippabgabe-quoten">${[['heim', h], ['remis', d], ['gast', a]].map(([q, v]) => `<${tag} class="${cls(q)}"${tag === 'a' ? ' href="https://sports.bwin.de/x?a=1&amp;b=2" target="_blank"' : ''}><span class="quote-label">1</span><span class="quote-text">${v}</span></${tag}>`).join('')}</div></td></tr>`;
test('Quoten: nur Buchmacher-Links, nicht Kicktipps eigene Info-Werte', () => {
  const html = `<table id="tippabgabeSpiele"><tr><th>Termin</th></tr>${oddsRow('FC Bayern München', 'SC Paderborn 07', '1.21', '8.50', '10')}${oddsRow('Werder Bremen', 'Bor. Mönchengladbach', '1,13', '17,3', '16,7', 'span')}${oddsRow('A', 'B', '2.10', '3.40', '3.25', 'a', q => `quote quote${q}`)}${oddsRow('C', 'D', '-', '-', '-')}</table>`;
  assert.deepEqual(parseOdds(html, 12), [
    { matchday: 12, home: 'FC Bayern München', away: 'SC Paderborn 07', h: 1.21, d: 8.5, a: 10 },
    { matchday: 12, home: 'A', away: 'B', h: 2.1, d: 3.4, a: 3.25 }
  ]);
});

const whatIfData = {
  players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }],
  matches: [
    { id: 1, matchday: 1, result: [2, 1] }, { id: 2, matchday: 1, result: [0, 0] },
    { id: 3, matchday: 2, result: [3, 0] }, { id: 4, matchday: 3, result: null }
  ],
  tips: [
    // A: viele knappe Treffer, B: ein exakter Treffer, C: nichts
    { player: 'a', match: 1, tip: [1, 0], points: 8 }, { player: 'a', match: 2, tip: [1, 1], points: 8 }, { player: 'a', match: 3, tip: [1, 0], points: 8 },
    { player: 'b', match: 1, tip: [2, 1], points: 10 }, { player: 'b', match: 2, tip: [1, 2], points: 0 }, { player: 'b', match: 3, tip: [3, 0], points: 10 },
    { player: 'c', match: 1, tip: [0, 1], points: 0 }, { player: 'c', match: 4, tip: [1, 1], points: null }
  ],
  standings: [
    { matchday: 1, players: [{ player: 'a', bonus: 0 }, { player: 'b', bonus: 0 }, { player: 'c', bonus: 5 }] },
    { matchday: 2, players: [{ player: 'a', bonus: 0 }, { player: 'b', bonus: 0 }, { player: 'c', bonus: 30 }] }
  ]
};
const table = opts => Object.fromEntries(whatIf(whatIfData, opts).rows.map(r => [r.id, [r.total, r.rank]]));
test('Was wäre wenn: Regeln, Zeitraum, Bonus und Tagessiege als Tiebreak', () => {
  assert.deepEqual(table({}), { a: [24, 2], b: [20, 3], c: [30, 1] });
  assert.deepEqual(table({ bonus: false }), { a: [24, 1], b: [20, 2], c: [0, 3] });
  // Klassisch: A 3+2+2 = 7 (Remis ohne exaktes Ergebnis = Tendenz), B 4+0+4 = 8
  assert.deepEqual(table({ rule: 'classic', bonus: false }), { a: [7, 2], b: [8, 1], c: [0, 3] });
  // Gleichstand: A tippt 4:1 statt 1:0 (Tordifferenz, 3 Pkt) -> 8:8, je ein Tagessieg -> geteilter Platz 1
  const tied = { ...whatIfData, tips: whatIfData.tips.map(t => t.player === 'a' && t.match === 3 ? { ...t, tip: [4, 1] } : t) };
  const tiedRows = whatIf(tied, { rule: 'classic', bonus: false }).rows;
  assert.deepEqual(tiedRows.map(r => [r.id, r.total, r.wins, r.rank]), [['a', 8, 1, 1], ['b', 8, 1, 1], ['c', 0, 0, 3]]);
  // Tagessieg entscheidet: ohne Spieltag 2 hat A den einzigen Sieg
  assert.deepEqual(whatIf(tied, { rule: 'tendency', bonus: false, to: 1 }).rows.map(r => [r.id, r.total, r.rank]), [['a', 2, 1], ['b', 1, 2], ['c', 0, 3]]);
  assert.deepEqual(table({ rule: 'tendency', bonus: false }), { a: [3, 1], b: [2, 2], c: [0, 3] });
  assert.deepEqual(table({ rule: 'exact', bonus: false }), { a: [0, 2], b: [2, 1], c: [0, 2] });
  // Nur Spieltag 2: Bonus ist die Differenz der Snapshots (30 - 5)
  assert.deepEqual(table({ from: 2, to: 2 }), { a: [8, 3], b: [10, 2], c: [25, 1] });
  assert.deepEqual(whatIf(whatIfData, { from: 3 }).days, []);
  assert.deepEqual(table({ from: 3 }), { a: [0, 1], b: [0, 1], c: [0, 1] });
});

test('football-data.co.uk: bwin-Schlussquoten, Schnitt als Ersatz, unbekannte Teams', () => {
  const head = 'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,BWH,BWD,BWA,BWCH,BWCD,BWCA,AvgCH,AvgCD,AvgCA';
  const csv = `\uFEFF${head}\nD1,28/08/2026,Bayern Munich,Stuttgart,5,1,1.25,7.25,8.75,1.22,7.5,10,1.21,7.37,9.88\r\nD1,29/08/2026,M'gladbach,FC Koln,0,0,2,3.5,3.6,,,,2.1,3.4,3.5\nD1,29/08/2026,Mainz,Hamburg,1,1,2,3.5,3.6,,,,,,`;
  assert.deepEqual(parseFootballData(csv), [
    { home: 'FC Bayern München', away: 'VfB Stuttgart', goals: [5, 1], h: 1.22, d: 7.5, a: 10, kind: 'bwin-Schlussquote' },
    { home: 'Bor. Mönchengladbach', away: '1. FC Köln', goals: [0, 0], h: 2.1, d: 3.4, a: 3.5, kind: 'Schnitt der Schlussquoten' }
  ]);
  assert.throws(() => parseFootballData(`${head}\nD1,1,Atlantis,Stuttgart,0,0,,,,2,3,4,,,`), /Atlantis/);
});
