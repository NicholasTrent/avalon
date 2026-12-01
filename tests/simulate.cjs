/*!
 * simulate.cjs — 蒙特卡洛实测
 *
 * 目的：用"独立的行为模型"生成大量对局记录，喂给分析引擎，看它到底准不准。
 * 关键点：模拟器生成行为时**不使用引擎的似然模型**，只用"人怎么打"的常识规则，
 *        所以我们测的是"引擎能不能从真实牌局里反推出真相"，而不是自证。
 *
 * 用法：
 *   node tests/simulate.cjs             # 每个板子 120 局
 *   node tests/simulate.cjs 300         # 每个板子 300 局
 */
'use strict';

const E = require('../engine.js');

/* ============ 随机数（可复现） ============ */

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/* ============ 板子 ============ */

const BOARDS = [
  { key: 'A', name: '10人 · 双术士（梅林/派西/好术士 + 莫甘娜/莫德雷德/刺客/坏术士）· 每局 1 次反转', n: 10, opts: { sorcGood: true, sorcEvil: true }, rule: 'one' },
  { key: 'A\u2032', name: '10人 · 双术士 · 反转不限次数', n: 10, opts: { sorcGood: true, sorcEvil: true }, rule: 'free' },
  { key: 'B', name: '10人 · 仅坏术士 · 每局 1 次', n: 10, opts: { sorcEvil: true }, rule: 'one' },
  { key: 'C', name: '10人 · 仅好术士 · 每局 1 次', n: 10, opts: { sorcGood: true }, rule: 'one' },
  { key: 'D', name: '10人 · 无术士（对照组）', n: 10, opts: {}, rule: 'one' },
  { key: 'E', name: '10人 · 双术士 + 红蓝兰斯洛特 · 每局 1 次', n: 10, opts: { sorcGood: true, sorcEvil: true, lancelot: true }, rule: 'one' },
];

/* ============ 模拟器 ============ */

function expandRoles(counts) {
  const list = [];
  for (const r of E.ROLE_ORDER) for (let i = 0; i < (counts[r] || 0); i++) list.push(r);
  return list;
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/**
 * 模拟一局。返回 { game, truth: {evil:[], merlin, sorcGood, sorcEvil, red, blue}, swapRound }
 */
function simulateGame(board, rng) {
  const n = board.n;
  const counts = E.buildRoles(n, board.opts);
  const roleList = shuffle(expandRoles(counts), rng);
  if (roleList.length !== n) throw new Error('角色总数不等于人数: ' + roleList.length + ' vs ' + n);

  const ids = [];
  const players = [];
  const roleOf = {};
  for (let i = 0; i < n; i++) {
    const id = 'p' + (i + 1);
    ids.push(id);
    players.push({ id, name: 'P' + (i + 1) });
    roleOf[id] = roleList[i];
  }

  const side = {};
  ids.forEach(id => { side[id] = E.ROLES[roleOf[id]].side; });

  const byRole = r => ids.filter(id => roleOf[id] === r);
  const merlin = byRole('merlin')[0] || null;
  const sorcGood = byRole('sorcererGood')[0] || null;
  const sorcEvil = byRole('sorcererEvil')[0] || null;
  const lancelots = byRole('lancelotBlue').concat(byRole('lancelotRed'));

  const hasLancelot = lancelots.length === 2;
  const swapRound = hasLancelot ? (1 + Math.floor(rng() * 2)) : null;
  let swapped = false;
  function maybeSwap(round) {
    if (!hasLancelot || swapped || swapRound === null || round <= swapRound) return;
    swapped = true;
    for (const id of lancelots) side[id] = side[id] === 'evil' ? 'good' : 'evil';
  }

  // 每个人的"表内信任度"（好人视角），0=很可疑 1=很可信
  const trust = {};
  ids.forEach(id => { trust[id] = 0.7; });

  const missions = [];
  const speeches = [];
  let goodWins = 0, evilWins = 0;
  let leaderIdx = Math.floor(rng() * n);
  let flipUsed = false;

  const evilIds = () => ids.filter(id => side[id] === 'evil');

  function pickTeam(size) {
    const leader = ids[leaderIdx];
    const isEvil = side[leader] === 'evil';
    const team = new Set([leader]);
    const others = ids.filter(id => id !== leader);

    if (isEvil) {
      // 坏人领队：想塞 1 个坏人（偶尔 2 个），其余挑"看起来干净"的
      const mates = evilIds().filter(id => id !== leader);
      const wantExtra = size >= 3 && rng() < 0.22 ? 2 : 1;
      const pool = shuffle(mates.slice(), rng);
      let added = 0;
      // 领队自己如果是坏人，已经算 1 个
      const selfCounts = 1;
      for (const m of pool) {
        if (added + selfCounts >= wantExtra) break;
        if (team.size >= size) break;
        team.add(m); added++;
      }
      const rest = others.filter(id => !team.has(id))
        .sort((a, b) => trust[b] - trust[a] + (rng() - 0.5) * 0.3);
      for (const id of rest) { if (team.size >= size) break; team.add(id); }
    } else {
      // 好人领队：从最信任的人里挑，带一点随机
      const pool = others.slice().sort((a, b) => trust[b] - trust[a] + (rng() - 0.5) * 0.4);
      for (const id of pool) { if (team.size >= size) break; team.add(id); }
    }
    return Array.from(team);
  }

  function voteAll(team) {
    const votes = {};
    const inTeam = new Set(team);
    const teamEvils = team.filter(id => side[id] === 'evil').length;
    for (const id of ids) {
      const isEvil = side[id] === 'evil';
      let pYes;
      if (isEvil) {
        if (inTeam.has(id)) pYes = 0.92;
        else if (teamEvils > 0) pYes = teamEvils >= 2 && team.length <= 3 ? 0.7 : 0.85;
        else pYes = 0.16;                       // 干净队伍，坏人想否
        if (rng() < 0.08) pYes = 1 - pYes;      // 手滑
      } else {
        if (inTeam.has(id)) pYes = 0.88;
        else {
          const avgTrust = team.reduce((a, t) => a + trust[t], 0) / team.length;
          pYes = clamp(0.25 + avgTrust * 0.8, 0.08, 0.92);
          if (rng() < 0.1) pYes = 1 - pYes;     // 好人也会瞎投
        }
      }
      votes[id] = rng() < pYes ? 'yes' : 'no';
    }
    return votes;
  }

  function failProb(round) {
    if (evilWins >= 2) return 0.95;
    if (goodWins >= 2) return 0.9;
    if (round === 1) return 0.7;
    return 0.85;
  }

  function saySomething(round) {
    const evilNow = id => side[id] === 'evil';
    // 每轮 0~2 条发言，贴近现场实际记录密度
    const times = rng() < 0.28 ? 0 : (rng() < 0.72 ? 1 : 2);
    const last = missions[missions.length - 1];
    const lastTeam = (last && last.outcome === 'fail' && last.attempts.length)
      ? (last.attempts[last.attempts.length - 1].team || []) : [];

    for (let k = 0; k < times; k++) {
      const speaker = ids[Math.floor(rng() * n)];
      const sEvil = evilNow(speaker);
      const isMerlin = speaker === merlin;
      const isPercival = roleOf[speaker] === 'percival';
      const r = rng();

      if (r < 0.70) {
        let pool;
        if (isMerlin) {
          // 梅林知道除莫德雷德外的坏人：一半时候直接踩，一半时候装普通人
          const known = ids.filter(id => id !== speaker && evilNow(id) && roleOf[id] !== 'mordred');
          pool = (known.length && rng() < 0.55) ? known.slice() : ids.filter(id => id !== speaker);
          pool.sort((a, b) => (evilNow(b) ? 1 : 0) - (evilNow(a) ? 1 : 0) + (rng() - 0.5) * 0.4);
        } else if (sEvil) {
          // 坏人踩好人（优先踩"看起来干净"的），偶尔踩队友做戏
          const goodOnes = ids.filter(id => id !== speaker && !evilNow(id));
          const mates = ids.filter(id => id !== speaker && evilNow(id));
          pool = (mates.length && rng() < 0.1) ? mates.slice() : goodOnes.slice();
          if (!pool.length) pool = ids.filter(id => id !== speaker);
          pool.sort((a, b) => (trust[b] - trust[a]) + (rng() - 0.5) * 0.3);
        } else {
          // 好人踩上轮失败队里的人，没有就按"最不信任"来
          const sus = lastTeam.filter(id => id !== speaker);
          pool = (sus.length && rng() < 0.65) ? sus.slice() : ids.filter(id => id !== speaker);
          pool.sort((a, b) => (trust[a] - trust[b]) + (rng() - 0.5) * 0.5);
        }
        const target = pool[0];
        if (target) {
          speeches.push({ id: 's' + speeches.length, speaker, kind: 'accuse', targets: [target], claim: '', text: '', round });
          trust[target] = clamp(trust[target] - 0.08, 0, 1);
        }
      } else if (r < 0.90) {
        let pool;
        if (isPercival) {
          // 派西维尔会保他看到的两个人之一（他不知道谁真）
          const two = [merlin, ids.find(id => roleOf[id] === 'morgana')].filter(Boolean).filter(id => id !== speaker);
          pool = two.length ? two : ids.filter(id => id !== speaker);
        } else if (sEvil) {
          const mates = ids.filter(id => id !== speaker && evilNow(id));
          pool = (mates.length && rng() < 0.6) ? mates.slice() : ids.filter(id => id !== speaker);
        } else {
          pool = ids.filter(id => id !== speaker).sort((a, b) => trust[b] - trust[a]);
        }
        const target = pool[Math.floor(rng() * pool.length)];
        if (target) {
          speeches.push({ id: 's' + speeches.length, speaker, kind: 'defend', targets: [target], claim: '', text: '', round });
        }
      } else {
        // 有人跳身份（含坏人假冒）
        const role = rng() < 0.6 ? 'merlin' : 'percival';
        speeches.push({ id: 's' + speeches.length, speaker, kind: 'claim', targets: [], claim: role, text: '', round });
      }
    }
  }

  for (let round = 1; round <= 5 && goodWins < 3 && evilWins < 3; round++) {
    maybeSwap(round);
    const size = E.missionSize(n, round);
    const req = E.failsRequired(n, round);

    let attempts = [];
    let approved = false;
    let team = [];
    for (let att = 0; att < 5; att++) {
      team = pickTeam(size);
      const votes = voteAll(team);
      const yes = Object.values(votes).filter(v => v === 'yes').length;
      approved = yes > n - yes;
      attempts.push({ team, votes, approved });
      if (approved) break;
      leaderIdx = (leaderIdx + 1) % n;
    }

    if (!approved) {
      missions.push({ index: round, size, failsRequired: req, attempts, outcome: 'rejected', failCount: 0 });
      evilWins++;
      break;
    }

    let fails = 0;
    for (const id of team) if (side[id] === 'evil' && rng() < failProb(round)) fails++;
    let result = fails >= req ? 'fail' : 'success';
    const naturalResult = result;
    const naturalFails = fails;

    // 术士反转：按他们“以为队伍干不干净”来决定，不看上帝视角
    const avgTrust = team.reduce((a, t) => a + trust[t], 0) / team.length;
    const canUse = board.rule !== 'one' || !flipUsed;
    if (canUse) {
      if (sorcGood && team.indexOf(sorcGood) >= 0 && result === 'fail') {
        if (rng() < clamp(0.2 + 0.6 * (1 - avgTrust), 0, 0.9)) { result = 'success'; flipUsed = true; }
      } else if (sorcEvil && team.indexOf(sorcEvil) >= 0 && result === 'success') {
        if (rng() < clamp(0.2 + 0.6 * avgTrust, 0, 0.9)) { result = 'fail'; flipUsed = true; }
      }
    }

    const seenCount = (sorcGood || sorcEvil) ? null : fails;

    missions.push({
      index: round, size, failsRequired: req, attempts,
      outcome: result, failCount: seenCount,
      _natural: naturalResult,          // 仅供诊断：未被反转时的真实结果
      _naturalFails: naturalFails,
    });

    if (result === 'success') {
      goodWins++;
      for (const id of team) trust[id] = clamp(trust[id] + 0.12, 0, 1);
    } else {
      evilWins++;
      for (const id of team) trust[id] = clamp(trust[id] - 0.3, 0, 1);
    }
    saySomething(round);
    leaderIdx = (leaderIdx + 1) % n;
  }

  const game = {
    id: 'sim', name: '', createdAt: new Date().toISOString(),
    playerCount: n, roles: counts, lancelotSwapRound: swapRound,
    sorcUses: board.rule === 'one' ? 1 : 99,
    selfId: null, players, missions, speeches, revealed: {},
  };

  const truth = {
    evil: ids.filter(id => E.ROLES[roleOf[id]].side === 'evil'),
    merlin, sorcGood, sorcEvil,
    red: byRole('lancelotRed')[0] || null,
    blue: byRole('lancelotBlue')[0] || null,
  };
  return { game, truth };
}

/* ============ 评估 ============ */

function evaluate(game, truth, res) {
  const k = truth.evil.length;
  const topk = res.evilRank.slice(0, k).map(e => e.id);
  const hit = topk.filter(id => truth.evil.indexOf(id) >= 0).length;
  let brier = 0;
  const m = {};
  res.evilRank.forEach(e => { m[e.id] = e.p; brier += Math.pow(e.p - (truth.evil.indexOf(e.id) >= 0 ? 1 : 0), 2); });
  return {
    hitRate: hit / k,
    perfect: hit === k ? 1 : 0,
    first: truth.evil.indexOf(res.evilRank[0].id) >= 0 ? 1 : 0,
    brier: brier / res.evilRank.length,
    pTop: m[res.evilRank[0].id],
    pTrueMean: truth.evil.reduce((a, id) => a + m[id], 0) / k,
    pFalseMean: res.evilRank.filter(e => truth.evil.indexOf(e.id) < 0).reduce((a, e) => a + e.p, 0) / Math.max(1, res.evilRank.length - k),
  };
}

function runBoard(board, games, seed, analyzeOpts) {
  const rng = mulberry32(seed);
  const opts = Object.assign({ selfKnownGood: false }, analyzeOpts || {});
  const acc = { hit: 0, perfect: 0, first: 0, brier: 0, pTop: 0, pTrue: 0, pFalse: 0, ms: 0, rounds: 0 };
  const byPhase = { 1: [], 2: [], 3: [], 4: [] };
  let ok = 0;

  for (let g = 0; g < games; g++) {
    const { game, truth } = simulateGame(board, rng);
    const t0 = Date.now();
    const res = E.analyze(game, opts);
    acc.ms += Date.now() - t0;
    if (!res.ok) continue;
    ok++;

    const r = evaluate(game, truth, res);
    acc.hit += r.hitRate; acc.perfect += r.perfect; acc.first += r.first;
    acc.brier += r.brier; acc.pTop += r.pTop; acc.pTrue += r.pTrueMean; acc.pFalse += r.pFalseMean;

    // 分阶段：只取前 1/2/3 轮做一次推理，看收敛速度
    for (let cut = 1; cut <= 3; cut++) {
      if (game.missions.length < cut) break;
      const sub = Object.assign({}, game, { missions: game.missions.slice(0, cut) });
      const r2 = evaluate(game, truth, E.analyze(sub, Object.assign({}, opts, { variants: false })));
      byPhase[cut].push(r2.hitRate);
    }
  }

  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  return {
    games: ok,
    hit: acc.hit / ok, perfect: acc.perfect / ok, first: acc.first / ok,
    brier: acc.brier / ok, pTop: acc.pTop / ok, pTrue: acc.pTrue / ok, pFalse: acc.pFalse / ok,
    ms: acc.ms / ok,
    phase: { 1: avg(byPhase[1]), 2: avg(byPhase[2]), 3: avg(byPhase[3]) },
    baseline: 0,
  };
}

/* ============ 主流程 ============ */

function main() {
  const N_GAMES = parseInt(process.argv[2] || '120', 10);
  const SPW = process.env.SPW != null ? parseFloat(process.env.SPW) : 1;
  const SACC = process.env.SACC ? process.env.SACC.split(',').map(Number) : null;
  const SDEF = process.env.SDEF ? process.env.SDEF.split(',').map(Number) : null;
  function analyzeOpts() {
    const o = { speechWeight: SPW };
    if (SACC) o.speechAcc = SACC;
    if (SDEF) o.speechDef = SDEF;
    return o;
  }
  const pct = x => (x * 100).toFixed(1) + '%';

  console.log('阿瓦隆引擎 · 实测（' + N_GAMES + ' 局/板子，发言权重 ' + SPW +
    (SACC ? '，踩人表 ' + SACC.join('/') : '') + (SDEF ? '，保人表 ' + SDEF.join('/') : '') + '）');
  console.log('说明：模拟器按"人的常识打法"生成记录，不使用引擎的似然参数；随机猜的命中率基线 = 坏人数/人数 = 40%\n');

  const rows = [];
  BOARDS.forEach((b, i) => {
    const r = runBoard(b, N_GAMES, 12345 + i * 777, analyzeOpts());
    rows.push({ b, r });
    console.log('【' + b.key + '】' + b.name);
    console.log('  top4 命中率   ' + pct(r.hit) + '   （随机基线 40%）');
    console.log('  一次全对      ' + pct(r.perfect));
    console.log('  头号嫌疑正确  ' + pct(r.first));
    console.log('  Brier 分数    ' + r.brier.toFixed(3) + '   （越低头越准；恒猜 0.4 约 0.24）');
    console.log('  平均概率      真坏人 ' + pct(r.pTrue) + ' / 真好人 ' + pct(r.pFalse));
    console.log('  第1/2/3轮后命中 ' + pct(r.phase[1]) + ' / ' + pct(r.phase[2]) + ' / ' + pct(r.phase[3]));
    console.log('  平均耗时      ' + r.ms.toFixed(1) + 'ms/局');
    console.log('');
  });

  console.log('—— 汇总 ——');
  console.log('板子\t命中率\t全对\t头号正确\tBrier\t耗时');
  rows.forEach(({ b, r }) => {
    console.log(b.key + '\t' + pct(r.hit) + '\t' + pct(r.perfect) + '\t' + pct(r.first) + '\t' + r.brier.toFixed(3) + '\t' + r.ms.toFixed(0) + 'ms');
  });
}

if (require.main === module) main();
else module.exports = { simulateGame, evaluate, runBoard, BOARDS, mulberry32, expandRoles };

