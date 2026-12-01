/* 引擎单元测试 v2：node tests/engine.test.cjs */
'use strict';

const assert = require('assert');
const E = require('../engine.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    console.error('  ✗ ' + name);
    console.error('    ' + err.message);
    process.exitCode = 1;
  }
}

function addMission(g, team, outcome, failCount, votes, round) {
  const idx = round || (g.missions.length + 1);
  g.missions.push({
    index: idx,
    size: E.missionSize(g.playerCount, idx),
    failsRequired: E.failsRequired(g.playerCount, idx),
    attempts: [{ team: team, votes: votes || {}, approved: outcome !== 'rejected' }],
    outcome: outcome,
    failCount: (failCount === undefined ? (outcome === 'fail' ? 1 : 0) : failCount),
  });
}

function P(res) {
  const m = {};
  res.evilRank.forEach(e => { m[e.id] = e.p; });
  return m;
}

console.log('阿瓦隆引擎 v2 测试');

/* ---------------- 规则 ---------------- */

test('规则表：人数 / 队伍规模 / 失败卡要求', () => {
  assert.strictEqual(E.sideCounts(E.buildRoles(5, {})).evil, 2);
  assert.strictEqual(E.sideCounts(E.buildRoles(7, {})).evil, 3);
  assert.strictEqual(E.sideCounts(E.buildRoles(10, {})).evil, 4);
  assert.deepStrictEqual(E.TEAM_SIZES[7], [2, 3, 3, 4, 4]);
  assert.strictEqual(E.failsRequired(7, 4), 2);
  assert.strictEqual(E.failsRequired(6, 4), 1);
  assert.strictEqual(E.missionSize(8, 5), 5);
});

test('角色配置：扩展角色不改变人数与阵营平衡', () => {
  for (let n = 5; n <= 10; n++) {
    [ {}, { lancelot: true }, { sorcerer: 'good' }, { sorcerer: 'evil' },
      { lancelot: true, sorcerer: 'good' }, { lancelot: true, sorcerer: 'evil' } ].forEach(opts => {
      const r = E.buildRoles(n, opts);
      const s = E.sideCounts(r);
      assert.strictEqual(s.good + s.evil, n, n + '人 ' + JSON.stringify(opts) + ' 总人数不对');
      assert.ok(s.good > 0 && s.evil > 0);
    });
  }
});

test('组合数正确', () => {
  assert.strictEqual(E.combinations([1, 2, 3, 4, 5], 2).length, 10);
  assert.strictEqual(E.combinations([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4).length, 210);
});

/* ---------------- 基础推断 ---------------- */

test('无信息时概率基本均等', () => {
  const g = E.defaultGame(7);
  const r = E.analyze(g, { selfKnownGood: false });
  r.evilRank.forEach(e => assert.ok(Math.abs(e.p - 3 / 7) < 0.03, e.name + '=' + e.p));
});

test('失败任务：队内至少 1 个坏人', () => {
  const g = E.defaultGame(7);
  addMission(g, ['p1', 'p4'], 'fail', 1);
  const m = P(E.analyze(g, { selfKnownGood: false }));
  assert.ok(m.p1 + m.p4 > 0.7, 'p1+p4=' + (m.p1 + m.p4));
  assert.ok(m.p2 < 3 / 7, 'p2=' + m.p2);
});

test('失败 2 张：队内至少 2 个坏人', () => {
  const g = E.defaultGame(8);
  addMission(g, ['p1', 'p2', 'p3', 'p4'], 'fail', 2);
  const m = P(E.analyze(g, { selfKnownGood: false }));
  assert.ok(m.p1 + m.p2 + m.p3 + m.p4 > 2.1, '队内概率和=' + (m.p1 + m.p2 + m.p3 + m.p4));
});

test('成功任务：队内可疑度显著低于队外', () => {
  const g = E.defaultGame(7);
  addMission(g, ['p1', 'p2', 'p3', 'p4', 'p5'], 'success', 0);
  const m = P(E.analyze(g, { selfKnownGood: false }));
  assert.ok(m.p6 > m.p1 && m.p7 > m.p1, 'p6=' + m.p6 + ' p1=' + m.p1);
  assert.ok(m.p1 < 0.36, 'p1=' + m.p1);
  assert.ok(m.p6 > 0.5, 'p6=' + m.p6);
});

test('「我是好人」硬约束：自己概率为 0', () => {
  const g = E.defaultGame(7);
  g.selfId = 'p3';
  const r = E.analyze(g, { selfKnownGood: true });
  assert.strictEqual(r.evilRank.find(e => e.id === 'p3').p, 0);
});

test('派西维尔视野：两人中恰好一坏', () => {
  const g = E.defaultGame(7);
  g.speeches.push({ id: 's1', speaker: 'p1', kind: 'claim', claim: 'percival_view', targets: ['p2', 'p3'], text: '', round: 1 });
  const m = P(E.analyze(g, { selfKnownGood: false }));
  assert.ok(Math.abs(m.p2 + m.p3 - 1) < 0.02, 'p2+p3=' + (m.p2 + m.p3));
  assert.ok(m.p4 > 0.2);
});

test('票型：坏人给「有自己人」的队伍投赞成会被识别', () => {
  const g = E.defaultGame(7);
  addMission(g, ['p1', 'p2'], 'fail', 1, {
    p1: 'yes', p2: 'yes', p3: 'no', p4: 'no', p5: 'no', p6: 'yes', p7: 'no',
  });
  const m = P(E.analyze(g, { selfKnownGood: false }));
  assert.ok(m.p6 > m.p3, 'p6=' + m.p6 + ' p3=' + m.p3);
});

test('失败卡数超过队内人数 → 提示矛盾', () => {
  const g = E.defaultGame(5);
  addMission(g, ['p1'], 'fail', 2);
  const r = E.analyze(g, { selfKnownGood: false });
  assert.ok(r.ok);
  assert.ok(r.notes.some(t => t.indexOf('⚠️') >= 0));
});

/* ---------------- 术士 ---------------- */

test('好术士：成功不再等于清白（队内可疑度上升）', () => {
  const g1 = E.defaultGame(7);
  addMission(g1, ['p1', 'p2', 'p3'], 'success', null);   // 牌数未知
  const a = P(E.analyze(g1, { selfKnownGood: false, variants: false }));

  const g2 = E.defaultGame(7, null, { sorcerer: 'good' });
  addMission(g2, ['p1', 'p2', 'p3'], 'success', null);
  const b = P(E.analyze(g2, { selfKnownGood: false, variants: false }));

  assert.ok(b.p1 > a.p1 + 0.03, '无术士 ' + a.p1.toFixed(2) + ' vs 好术士 ' + b.p1.toFixed(2));
  assert.ok(b.p4 < a.p4, '队外可疑度应下降');
});

test('好术士：术士嫌疑集中在"救过场"的队伍里', () => {
  const g = E.defaultGame(7, null, { sorcerer: 'good' });
  addMission(g, ['p1', 'p2', 'p3'], 'success', null);
  const r = E.analyze(g, { selfKnownGood: false, variants: false });
  const top3 = r.roleGuess.sorcerer.slice(0, 3).map(x => x.id).sort();
  assert.deepStrictEqual(top3, ['p1', 'p2', 'p3']);
});

test('坏术士：成功任务反而洗白队内（术士不敢在队里）', () => {
  const g1 = E.defaultGame(7);
  addMission(g1, ['p1', 'p2', 'p3'], 'success', null);
  const a = P(E.analyze(g1, { selfKnownGood: false, variants: false }));

  const g2 = E.defaultGame(7, null, { sorcerer: 'evil' });
  addMission(g2, ['p1', 'p2', 'p3'], 'success', null);
  const b = P(E.analyze(g2, { selfKnownGood: false, variants: false }));

  assert.ok(b.p1 < a.p1, '坏术士 ' + b.p1.toFixed(2) + ' 应低于无术士 ' + a.p1.toFixed(2));
});

test('牌面公开时不做反转推断', () => {
  const g = E.defaultGame(7, null, { sorcerer: 'good' });
  addMission(g, ['p1', 'p2', 'p3'], 'success', 0);  // 明确 0 张失败
  const r = E.analyze(g, { selfKnownGood: false, variants: false });
  const m = P(r);
  // 3 人车里 0 失败 → 与无术士一致地排除
  assert.ok(m.p1 < 0.3, 'p1=' + m.p1);
});

/* ---------------- 兰斯洛特 ---------------- */

test('红蓝兰斯洛特：互换后阵营对调', () => {
  const g = E.defaultGame(8, null, { lancelot: true });
  assert.ok(E.sideCounts(g.roles).good + E.sideCounts(g.roles).evil === 8);
  // 第 1 轮：p1,p2,p3 成功（此时都干净）
  addMission(g, ['p1', 'p2', 'p3'], 'success', 0);
  // 第 1 轮之后互换
  g.lancelotSwapRound = 1;
  // 第 2 轮：同一批人失败
  addMission(g, ['p1', 'p2', 'p3'], 'fail', 1);

  const r = E.analyze(g, { selfKnownGood: false, variants: false });
  const blue = r.roleGuess.blue;
  assert.ok(blue.length > 0, '应该有蓝兰斯洛特推断');
  // 第 2 轮的坏人最可能来自"由好转坏"的蓝兰斯洛特
  assert.ok(['p1', 'p2', 'p3'].indexOf(blue[0].id) >= 0, '蓝兰斯洛特第一名=' + blue[0].id);
  const inTeam = blue.filter(x => ['p1', 'p2', 'p3'].indexOf(x.id) >= 0).reduce((a, b) => a + b.p, 0);
  const outTeam = blue.filter(x => ['p1', 'p2', 'p3'].indexOf(x.id) < 0);
  const outMax = outTeam.length ? outTeam[0].p : 0;
  assert.ok(inTeam > 0.55, '队内蓝兰斯洛特概率和=' + inTeam);
  assert.ok(blue[0].p > outMax * 1.5, '队内应显著高于队外: ' + blue[0].p + ' vs ' + outMax);
});

test('未互换时不会凭空产生"由好变坏"的推断', () => {
  const g = E.defaultGame(8, null, { lancelot: true });
  addMission(g, ['p1', 'p2', 'p3'], 'success', 0);
  g.lancelotSwapRound = null;
  addMission(g, ['p1', 'p2', 'p3'], 'fail', 1);
  const r = E.analyze(g, { selfKnownGood: false, variants: false });
  assert.ok(r.ok);
  // 矛盾记录会被降级提示，但不能崩
  assert.ok(r.evilRank.length === 8);
});

/* ---------------- 输出 ---------------- */

test('稳健性区间包含点估计', () => {
  const g = E.defaultGame(7, null, { sorcerer: 'good' });
  addMission(g, ['p1', 'p2'], 'fail', null);
  const r = E.analyze(g, { selfKnownGood: false });
  const m = P(r);
  r.evilRank.forEach(e => {
    const b = r.band[e.id];
    assert.ok(b, e.id + ' 缺区间');
    assert.ok(b[0] <= m[e.id] + 1e-9 && m[e.id] <= b[1] + 1e-9, e.id + ' 区间不包含点估计');
  });
});

test('证据链：给出关键轮次', () => {
  const g = E.defaultGame(7);
  addMission(g, ['p1', 'p2'], 'fail', 1);
  addMission(g, ['p3', 'p4', 'p5'], 'success', 0);
  const r = E.analyze(g, { selfKnownGood: false, variants: false });
  const top = r.evilRank[0].id;
  const ev = r.evidence[top];
  assert.ok(ev && ev.missions.length === 2, '证据应覆盖 2 轮任务');
});

test('文本报告与 AI 提示词可生成', () => {
  const g = E.defaultGame(9, null, { sorcerer: 'good' });
  addMission(g, ['p1', 'p2', 'p3'], 'success', null);
  g.speeches.push({ id: 's1', speaker: 'p4', kind: 'accuse', targets: ['p1'], claim: '', text: '他第一轮很怪', round: 2 });
  g.speeches.push({ id: 's2', speaker: 'p5', kind: 'claim', claim: 'merlin', targets: [], text: '', round: 2 });
  const r = E.analyze(g);
  const text = E.buildTextReport(g, r);
  assert.ok(text.indexOf('可疑度排名') > 0);
  assert.ok(text.indexOf('角色推断') > 0);
  assert.ok(text.indexOf('推荐上车') > 0);
  const prompt = E.buildAIPrompt(g, r);
  assert.ok(prompt.indexOf('术士') > 0);
  assert.ok(prompt.length > 400);
});

test('性能：最重配置（10 人 + 术士 + 兰斯洛特）', () => {
  const g = E.defaultGame(10, null, { lancelot: true, sorcerer: 'good' });
  for (let i = 1; i <= 3; i++) {
    const size = E.missionSize(10, i);
    const team = [];
    for (let j = 1; j <= size; j++) team.push('p' + (((i + j) % 10) + 1));
    addMission(g, team, i === 2 ? 'fail' : 'success', null, {
      p1: 'yes', p2: 'no', p3: 'yes', p4: 'no', p5: 'yes',
      p6: 'no', p7: 'yes', p8: 'no', p9: 'yes', p10: 'no',
    });
  }
  const t0 = Date.now();
  E.analyze(g, { selfKnownGood: false });
  const ms = Date.now() - t0;
  assert.ok(ms < 1500, '单次分析 ' + ms + 'ms');
  console.log('    (10 人 + 术士 + 兰斯洛特: ' + ms + 'ms)');
});

/* ---------------- 发言证据 ---------------- */

test('发言证据：被多人指认的人嫌疑上升', () => {
  const g = E.defaultGame(7, null, {});
  const base = P(E.analyze(g));
  g.speeches = [
    { id: 's1', speaker: 'p1', kind: 'accuse', targets: ['p2'], claim: '', text: '', round: 1 },
    { id: 's2', speaker: 'p3', kind: 'accuse', targets: ['p2'], claim: '', text: '', round: 1 },
    { id: 's3', speaker: 'p5', kind: 'accuse', targets: ['p2'], claim: '', text: '', round: 1 },
  ];
  const after = P(E.analyze(g));
  const top = E.analyze(g).evilRank[0];
  assert.ok(after.p2 > base.p2 + 0.02, '被踩后嫌疑应上升：' + base.p2.toFixed(3) + ' → ' + after.p2.toFixed(3));
  assert.strictEqual(top.id, 'p2', '头号嫌疑人应是被踩的人');
});
test('发言证据：保人会降低嫌疑，且权重 0 时完全忽略', () => {
  const g = E.defaultGame(7, null, {});
  g.speeches = [
    { id: 's1', speaker: 'p1', kind: 'defend', targets: ['p2'], claim: '', text: '', round: 1 },
    { id: 's2', speaker: 'p3', kind: 'defend', targets: ['p2'], claim: '', text: '', round: 1 },
  ];
  const on = P(E.analyze(g));
  const off = P(E.analyze(g, { speechWeight: 0 }));
  const base = P(E.analyze(Object.assign({}, g, { speeches: [] })));
  assert.ok(on.p2 < base.p2 - 0.01, '被保后嫌疑应下降');
  assert.ok(Math.abs(off.p2 - base.p2) < 1e-9, '权重 0 时应与没有发言完全一致');
});

test('发言证据：自己说的话不作为推断依据', () => {
  const g = E.defaultGame(7, null, {});
  g.selfId = 'p1';
  const base = P(E.analyze(g, { selfKnownGood: true }));
  g.speeches = [
    { id: 's1', speaker: 'p1', kind: 'accuse', targets: ['p2'], claim: '', text: '', round: 1 },
    { id: 's2', speaker: 'p1', kind: 'accuse', targets: ['p3'], claim: '', text: '', round: 1 },
  ];
  const after = P(E.analyze(g, { selfKnownGood: true }));
  Object.keys(base).forEach(id => {
    assert.ok(Math.abs(after[id] - base[id]) < 1e-9, '自己发言不应改变 ' + id + ' 的结论');
  });
});

console.log('\n通过 ' + passed + ' 项' + (process.exitCode ? '，有失败' : '，全部通过'));
