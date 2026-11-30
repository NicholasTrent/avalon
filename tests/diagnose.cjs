/* 归因实验：任务结果 vs 票型，各自贡献多少信息
 * 用法: node tests/diagnose.cjs [局数]
 */
'use strict';
const E = require('../engine.js');
const sim = require('./simulate.cjs');

const N = parseInt(process.argv[2] || '120', 10);

function strip(game, mode) {
  const g = JSON.parse(JSON.stringify(game));
  if (mode === 'votes') g.missions.forEach(m => { m.outcome = 'pending'; });
  if (mode === 'missions') g.missions.forEach(m => m.attempts.forEach(a => { a.votes = {}; }));
  return g;
}

function run(board, mode) {
  const rng = sim.mulberry32(20240101);
  const acc = { hit: 0, n: 0, brier: 0 };
  for (let i = 0; i < N; i++) {
    const { game, truth } = sim.simulateGame(board, rng);
    const g = strip(game, mode);
    const res = E.analyze(g, { selfKnownGood: false, variants: false });
    const r = sim.evaluate(g, truth, res);
    acc.hit += r.hitRate; acc.brier += r.brier; acc.n++;
  }
  return { hit: acc.hit / acc.n, brier: acc.brier / acc.n };
}

const boards = {
  '双术士·1次': { n: 10, opts: { sorcGood: true, sorcEvil: true }, rule: 'one' },
  '无术士': { n: 10, opts: {}, rule: 'one' },
};
const pct = x => (x * 100).toFixed(1) + '%';

for (const name of Object.keys(boards)) {
  const b = boards[name];
  console.log('【' + name + '】');
  ['all', 'votes', 'missions'].forEach(mode => {
    const r = run(b, mode);
    const label = { all: '全量', votes: '只看票型', missions: '只看任务' }[mode];
    console.log('  ' + label + '\t命中 ' + pct(r.hit) + '\tBrier ' + r.brier.toFixed(3));
  });
}
