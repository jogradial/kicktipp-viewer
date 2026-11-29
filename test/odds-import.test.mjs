import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Quotenimport: nur Lücken, keine Duplikate, wiederholbar und Abbruch ohne Datenverlust', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kicktipp-odds-test-'));
  try {
    const existing = { matchday: 8, home: 'FC Bayern München', away: 'VfB Stuttgart', h: 1.3, d: 5, a: 8 };
    const missing = { matchday: 1, home: 'Bor. Mönchengladbach', away: '1. FC Köln', result: [0, 0] };
    const pending = { matchday: 12, home: 'FSV Mainz 05', away: 'Hamburger SV', result: null };
    await writeFile(join(dir, 'data.json'), JSON.stringify({ matches: [{ ...existing, result: [5, 1] }, missing, pending] }));
    await writeFile(join(dir, 'odds.json'), JSON.stringify([existing]));
    const head = 'HomeTeam,AwayTeam,FTHG,FTAG,BWCH,BWCD,BWCA';
    const row = "M'gladbach,FC Koln,0,0,2.1,3.4,3.5";
    const csv = `${head}\nBayern Munich,Stuttgart,5,1,1.22,7.5,10\n${row}\n${row}\nMainz,Hamburg,1,1,2,3,4`;
    const path = join(dir, 'odds.csv');
    await writeFile(path, csv);
    const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../export/import-odds-csv.mjs', import.meta.url)), path], {
      env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8'
    });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const saved = await readFile(join(dir, 'odds.json'), 'utf8');
    const odds = JSON.parse(saved);
    assert.equal(odds.length, 2);
    assert.deepEqual(odds.find(o => o.matchday === 8), existing);
    assert.deepEqual(odds.find(o => o.matchday === 1), {
      matchday: 1, home: missing.home, away: missing.away, h: 2.1, d: 3.4, a: 3.5,
      source: 'football-data.co.uk (bwin-Schlussquote)'
    });
    assert.equal(run().status, 0);
    assert.equal(await readFile(join(dir, 'odds.json'), 'utf8'), saved);
    await writeFile(path, `${head}\n${row.replace('0,0', '1,0')}`);
    assert.notEqual(run().status, 0);
    assert.equal(await readFile(join(dir, 'odds.json'), 'utf8'), saved);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
