/*!
 * engine.js — 阿瓦隆智能分析引擎 v2
 * 纯逻辑、无依赖；浏览器挂 window.AvalonEngine，Node 下 require 可用。
 *
 * v2 相比 v1 的变化
 *   1. 支持扩展角色：好术士 / 坏术士（可反转整车结果）、红蓝兰斯洛特（可互换阵营）。
 *   2. 任务结果不再当成"铁证"：成功可能被坏术士翻掉，失败可能被好术士救回来。
 *   3. 隐藏变量从"谁是坏人"扩展为「开局坏人集合 × 谁红兰斯洛特 × 谁蓝兰斯洛特 × 谁术士」。
 *   4. 输出稳健性区间（术士不爱用 / 术士很爱用 两种极端下结论差多少），
 *      差值大就说明"这局结论不稳，别太当真"。
 *   5. 给出证据链：某个人为什么可疑，直接点名是哪几轮。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AvalonEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==================== 角色库 ==================== */

  const ROLES = {
    merlin:       { label: '梅林',          side: 'good', tag: 'core' },
    percival:     { label: '派西维尔',      side: 'good', tag: 'core' },
    loyal:        { label: '亚瑟的忠臣',    side: 'good', tag: 'core' },
    morgana:      { label: '莫甘娜',        side: 'evil', tag: 'core' },
    assassin:     { label: '刺客',          side: 'evil', tag: 'core' },
    mordred:      { label: '莫德雷德',      side: 'evil', tag: 'core' },
    oberon:       { label: '奥伯伦',        side: 'evil', tag: 'core' },
    minion:       { label: '莫德雷德的爪牙', side: 'evil', tag: 'core' },
    sorcererGood: { label: '好术士',        side: 'good', tag: 'ext', ability: 'reverse',
                    desc: '能把整车结果反转：本会失败的任务可以救成成功' },
    sorcererEvil: { label: '坏术士',        side: 'evil', tag: 'ext', ability: 'reverse',
                    desc: '能把整车结果反转：本会成功的任务可以翻成失败' },
    lancelotBlue: { label: '蓝兰斯洛特',    side: 'good', tag: 'ext', ability: 'swap',
                    desc: '与红兰斯洛特互换阵营（互换后变坏人）' },
    lancelotRed:  { label: '红兰斯洛特',    side: 'evil', tag: 'ext', ability: 'swap',
                    desc: '与蓝兰斯洛特互换阵营（互换后变好人）' },
  };

  const ROLE_ORDER = ['merlin', 'percival', 'loyal', 'morgana', 'assassin', 'mordred', 'oberon', 'minion',
    'sorcererGood', 'sorcererEvil', 'lancelotBlue', 'lancelotRed'];

  // 官方人数配置（角色计数）
  const PRESETS = {
    5:  { merlin: 1, percival: 1, loyal: 1, morgana: 1, assassin: 1 },
    6:  { merlin: 1, percival: 1, loyal: 2, morgana: 1, assassin: 1 },
    7:  { merlin: 1, percival: 1, loyal: 2, morgana: 1, oberon: 1, assassin: 1 },
    8:  { merlin: 1, percival: 1, loyal: 3, morgana: 1, mordred: 1, assassin: 1 },
    9:  { merlin: 1, percival: 1, loyal: 4, morgana: 1, mordred: 1, assassin: 1 },
    10: { merlin: 1, percival: 1, loyal: 4, morgana: 1, mordred: 1, oberon: 1, assassin: 1 },
  };

  const TEAM_SIZES = {
    5:  [2, 3, 2, 3, 3],
    6:  [2, 3, 4, 3, 4],
    7:  [2, 3, 3, 4, 4],
    8:  [3, 4, 4, 5, 5],
    9:  [3, 4, 4, 5, 5],
    10: [3, 4, 4, 5, 5],
  };

  /* ==================== 基础工具 ==================== */

  const POP = new Uint8Array(1024);
  for (let i = 1; i < 1024; i++) POP[i] = POP[i >> 1] + (i & 1);
  function popcount(x) { return POP[x & 1023]; }

  const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800];

  function missionSize(n, i) {
    const a = TEAM_SIZES[n];
    if (!a) return Math.max(2, Math.ceil(n / 2));
    return a[Math.min(Math.max(i - 1, 0), 4)];
  }
  function failsRequired(n, i) { return (i === 4 && n >= 7) ? 2 : 1; }

  function combinations(arr, k) {
    const out = [];
    const n = arr.length;
    if (k < 0 || k > n) return out;
    if (k === 0) return [[]];
    const idx = [];
    for (let i = 0; i < k; i++) idx.push(i);
    for (;;) {
      out.push(idx.map(i => arr[i]));
      let i = k - 1;
      while (i >= 0 && idx[i] === n - k + i) i--;
      if (i < 0) break;
      idx[i]++;
      for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
    }
    return out;
  }

  function binomPmf(n, k, p) {
    if (k < 0 || k > n) return 0;
    if (p <= 0) return k === 0 ? 1 : 0;
    if (p >= 1) return k === n ? 1 : 0;
    return FACT[n] / (FACT[k] * FACT[n - k]) * Math.pow(p, k) * Math.pow(1 - p, n - k);
  }

  function logSumExp(arr) {
    let m = -Infinity;
    for (let i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i];
    if (!isFinite(m)) return -Infinity;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += Math.exp(arr[i] - m);
    return m + Math.log(s);
  }

  /* ==================== 角色配置 ==================== */

  function buildRoles(n, opts) {
    const o = opts || {};
    const c = Object.assign({}, PRESETS[n] || {});
    ROLE_ORDER.forEach(r => { if (c[r] == null) c[r] = 0; });

    // 兰斯洛特：蓝顶替一个忠臣，红顶替一个爪牙（没有爪牙就顶替莫甘娜）
    if (o.lancelot) {
      if (c.loyal > 0) { c.loyal--; c.lancelotBlue++; }
      if (c.minion > 0) { c.minion--; c.lancelotRed++; }
      else if (c.morgana > 0) { c.morgana--; c.lancelotRed++; }
    }
    // 术士：好术士顶替忠臣；坏术士优先顶替爪牙 / 奥伯伦 / 莫甘娜 / 刺客
    if (o.sorcGood || o.sorcerer === 'good') {
      if (c.loyal > 0) { c.loyal--; c.sorcererGood++; }
    }
    if (o.sorcEvil || o.sorcerer === 'evil') {
      if (c.minion > 0) { c.minion--; c.sorcererEvil++; }
      else if (c.oberon > 0) { c.oberon--; c.sorcererEvil++; }
      else if (c.morgana > 0) { c.morgana--; c.sorcererEvil++; }
      else if (c.assassin > 0) { c.assassin--; c.sorcererEvil++; }
    }
    return c;
  }

  function sideCounts(roles) {
    let good = 0, evil = 0;
    if (!roles) return { good: 0, evil: 0 };
    for (const k in roles) {
      const r = ROLES[k];
      if (!r) continue;
      const c = roles[k] || 0;
      if (r.side === 'good') good += c; else evil += c;
    }
    return { good, evil };
  }

  function normalizeRoles(game, n) {
    const r = game && game.roles;
    if (r && typeof r === 'object') {
      const s = sideCounts(r);
      if (s.good + s.evil === n) return r;
    }
    return buildRoles(n, {});
  }

  function roleSummary(roles) {
    if (!roles) return '';
    return ROLE_ORDER.filter(r => (roles[r] || 0) > 0).map(r => {
      const c = roles[r];
      return ROLES[r].label + (c > 1 ? '×' + c : '');
    }).join(' · ');
  }

  function presetEvilCount(n) {
    return sideCounts(PRESETS[n] || {}).evil || 3;
  }

  /* ==================== 对局对象 ==================== */

  function defaultGame(playerCount, names, roleOpts) {
    const players = [];
    for (let i = 0; i < playerCount; i++) {
      players.push({ id: 'p' + (i + 1), name: (names && names[i]) || ('玩家' + (i + 1)) });
    }
    return {
      id: 'g' + Date.now().toString(36),
      name: '',
      createdAt: new Date().toISOString(),
      playerCount,
      roles: buildRoles(playerCount, roleOpts || {}),
      lancelotSwapRound: null,   // 第几轮之后红蓝互换；null = 未发生
      sorcUses: 99,              // 术士反转次数：99 = 不限（村规），1 = 每局一次
      selfId: null,
      players,
      missions: [],
      speeches: [],
      revealed: {},
      draft: { step: 'team', team: [], votes: {}, attempts: [] },
    };
  }

  /* ==================== 数据抽取 ==================== */

  function approvedTeam(m) {
    const atts = m.attempts || [];
    for (let i = atts.length - 1; i >= 0; i--) if (atts[i].approved) return atts[i].team || [];
    return atts.length ? (atts[atts.length - 1].team || []) : [];
  }

  /* ==================== 模型常量 ==================== */

  const P_GOOD_YES_SELF = 0.85;
  const P_GOOD_YES_OTHER = 0.72;
  const P_EVIL_YES_ALIGNED = 0.85;
  const P_EVIL_YES_CLEAN = 0.22;

  const REGIME_WEIGHT = { soft: 0.5, standard: 1, hard: 1.7 };

  function claimLogLik(claim, isEvil) {
    switch (claim) {
      case 'merlin':   return isEvil ? Math.log(0.10) : Math.log(0.030);
      case 'percival': return isEvil ? Math.log(0.090) : Math.log(0.090);
      case 'loyal':    return isEvil ? Math.log(0.050) : Math.log(0.120);
      case 'evil':     return isEvil ? Math.log(0.040) : Math.log(0.005);
      case 'sorcerer': return isEvil ? Math.log(0.060) : Math.log(0.030);
      default:         return 0;
    }
  }

  /* ==================== 主分析 ==================== */

  function analyze(game, options) {
    const opts = Object.assign({
      q: 0.85,               // 术士在“有反转时机”时真用掉那一次的概率
      selfKnownGood: true,
      regime: 'standard',
      variants: true,        // 是否计算稳健性区间（会多跑两遍）
      maxWorlds: 32000,
      beta: 0.7,
    }, options || {});

    const players = (game && game.players) || [];
    const n = players.length;
    if (n < 5) return { ok: false, reason: '至少需要 5 名玩家才能开局（当前 ' + n + ' 人）。' };

    const ids = players.map(p => p.id);
    const nameOf = {}, idxOf = {}, maskOf = {};
    players.forEach((p, i) => { nameOf[p.id] = p.name; idxOf[p.id] = i; maskOf[p.id] = 1 << i; });
    const allMask = (1 << n) - 1;

    const roles = normalizeRoles(game, n);
    const sc = sideCounts(roles);
    if (sc.evil < 1 || sc.good < 1) return { ok: false, reason: '角色配置不平衡，请重新设置。' };

    const evilCount = sc.evil;
    const hasSwap = (roles.lancelotRed > 0) && (roles.lancelotBlue > 0);
    const hasGoodSorc = roles.sorcererGood > 0;
    const hasEvilSorc = roles.sorcererEvil > 0;
    const sorcEnabled = hasGoodSorc || hasEvilSorc;
    const sorcSide = hasGoodSorc ? 'good' : (hasEvilSorc ? 'evil' : null);

    const swapRound = (hasSwap && typeof game.lancelotSwapRound === 'number')
      ? game.lancelotSwapRound : null;

    const missions = game.missions || [];
    const completed = missions.filter(m => m.outcome === 'success' || m.outcome === 'fail');
    const goodWins = completed.filter(m => m.outcome === 'success').length;
    const evilWins = completed.filter(m => m.outcome === 'fail').length;
    const rejectedRounds = missions.filter(m => m.outcome === 'rejected').length;

    // 每轮开始前的比分（估计坏人有没有动机做任务）
    const stateBefore = {};
    let gw = 0, ew = 0;
    for (const m of missions) {
      stateBefore[m.index] = { good: gw, evil: ew };
      if (m.outcome === 'success') gw++;
      else if (m.outcome === 'fail') ew++;
    }

    function failProb(m) {
      const st = stateBefore[m.index] || { good: 0, evil: 0 };
      if (st.evil >= 2) return 0.95;
      if (st.good >= 2) return 0.93;
      if (m.failsRequired >= 2) return 0.92;
      if (m.index === 1) return 0.72;
      return 0.82;
    }

    /* ---- 任务观测 ---- */
    const missionData = completed.map(m => {
      const team = (approvedTeam(m) || []).reduce((acc, id) => acc | (maskOf[id] || 0), 0);
      const outcomeFail = m.outcome === 'fail';
      const hasCount = (m.failCount !== null && m.failCount !== undefined);
      // 有术士时，"成功"也可能是被反转的（牌数未知），因此不能当成 0 失败
      const known = hasCount || (!outcomeFail && !sorcEnabled);

      // 共识度：这一轮大家有多相信这支队（赞成票占比）。
      // 术士反转是看"他觉得这队行不行"——所以这是关于反转的可观测线索。
      let yes = 0, no = 0;
      const atts = m.attempts || [];
      for (let i = atts.length - 1; i >= 0; i--) {
        if (!atts[i].approved) continue;
        const vv = atts[i].votes || {};
        for (const pid in vv) {
          if (vv[pid] === 'yes') yes++;
          else if (vv[pid] === 'no') no++;
        }
        break;
      }
      const cons = (yes + no) >= 4 ? Math.max(0.03, Math.min(0.97, yes / (yes + no))) : 0.55;

      return {
        index: m.index,
        team,
        req: m.failsRequired || 1,
        observedFail: outcomeFail,
        failKnown: known,
        failCount: hasCount ? m.failCount : 0,
        pFail: failProb(m),
        cons,
      };
    });

    /* ---- 票型观测 ---- */
    const votes = [];
    for (const m of missions) {
      for (const a of (m.attempts || [])) {
        const team = (a.team || []).reduce((acc, id) => acc | (maskOf[id] || 0), 0);
        const vv = a.votes || {};
        for (const pid in vv) {
          const v = vv[pid];
          if (v !== 'yes' && v !== 'no') continue;
          const pm = maskOf[pid];
          if (!pm) continue;
          votes.push({ voter: pm, team, yes: v === 'yes', self: (team & pm) !== 0, round: m.index });
        }
      }
    }

    /* ---- 声明 ---- */
    const claims = {};
    for (const s of (game.speeches || [])) {
      if (s.kind === 'claim' && s.claim) claims[s.speaker] = { claim: s.claim, targets: s.targets || [] };
    }
    const percViews = [];
    for (const pid in claims) {
      const c = claims[pid];
      if (c.claim === 'percival_view' && c.targets.length === 2) {
        const a = maskOf[c.targets[0]], b = maskOf[c.targets[1]];
        if (a && b) percViews.push({ by: pid, a, b });
      }
    }
    const claimList = [];
    for (const pid in claims) {
      const c = claims[pid];
      if (c.claim === 'percival_view') continue;
      if (maskOf[pid]) claimList.push({ mask: maskOf[pid], claim: c.claim });
    }

    /* ---- 发言（踩/保）----
     * 阿瓦隆里“谁踩谁”是很强的信号。这里不假设“好人一定踩得准”，
     * 只用一个最稳的结构假设：
     *   · 踩人更多发生在对立阵营之间（自己人之间踩得少）
     *   · 保人更多发生在同一阵营之间
     * 至于“被踩的人到底是好是坏”，由阵营人数比例自动决定：
     * 坏人是少数派，所以好人踩到坏人的绝对数量更多 → 被多人踩的人嫌疑上升。
     * 权重 speechWeight 控制强度（0 = 完全不使用）。
     * 自己说的话不作为证据：自己站哪边是已知的，用自己发言推别人会循环论证。
     */
    const SPEECH_ACC = [0.5, 1.0, 1.0, 0.5]; // [说话人好/目标好, 好/坏, 坏/好, 坏/坏] —— 相对倾向，不是概率
    const SPEECH_DEF = [1.6, 1.0, 1.0, 1.6];
    const speechPairs = [];
    {
      const seenPair = {};
      for (const s of (game.speeches || [])) {
        if (!s || (s.kind !== 'accuse' && s.kind !== 'defend')) continue;
        const sm = maskOf[s.speaker];
        if (!sm) continue;
        if (game.selfId && s.speaker === game.selfId) continue;
        for (const t of (s.targets || [])) {
          if (t === s.speaker) continue;
          if (game.selfId && t === game.selfId) continue;
          const tm = maskOf[t];
          if (!tm || tm === sm) continue;
          const key = s.kind + ':' + s.speaker + ':' + t;
          if (seenPair[key]) continue;   // 同一对人重复踩/保只算一次
          seenPair[key] = 1;
          speechPairs.push({ sm, tm, accuse: s.kind === 'accuse', round: s.round || 1 });
        }
      }
    }
    const speechWeight = opts.speechWeight == null ? 1 : Math.max(0, opts.speechWeight);
    const ACC_TAB = Array.isArray(opts.speechAcc) ? opts.speechAcc : SPEECH_ACC;
    const DEF_TAB = Array.isArray(opts.speechDef) ? opts.speechDef : SPEECH_DEF;
    const LOG_ACC = speechWeight > 0 ? ACC_TAB.map(p => Math.log(p) * speechWeight) : null;
    const LOG_DEF = speechWeight > 0 ? DEF_TAB.map(p => Math.log(p) * speechWeight) : null;
    const nSpeech = speechWeight > 0 ? speechPairs.length : 0;

    const selfMask = (game.selfId && maskOf[game.selfId]) ? maskOf[game.selfId] : 0;

    /* ---- 我的身份与视野（玩家自己知道的信息，作为硬约束） ---- */
    const myRole = (game.myRole && ROLES[game.myRole]) ? game.myRole : null;
    const mySide = myRole ? ROLES[myRole].side : null;
    const seenMask = (game.mySeen || []).reduce((a, id) => a | (maskOf[id] || 0), 0);
    const teamMask = (game.myTeam || []).reduce((a, id) => a | (maskOf[id] || 0), 0);
    const mordredInPlay = (roles.mordred || 0) > 0;

    /* ---- 世界枚举 ---- */
    // 两个降维开关：
    //   未发生互换时，谁是红/蓝不影响任务似然，不用枚举配对（否则白跑 20~30 倍）；
    //   所有任务牌面都公开时，术士无法制造歧义，也不用枚举术士身份。
    const usePair = hasSwap && swapRound !== null && missions.some(m => m.index > swapRound);
    const useSorc = sorcEnabled && missionData.some(m => !m.failKnown);
    const worldCap = opts.maxWorlds;
    const lancelotWays = usePair ? Math.max(1, evilCount) * Math.max(1, n - evilCount) : 1;
    const goodwill = useSorc && hasGoodSorc ? Math.max(1, n - evilCount) : 1;
    const evilwill = useSorc && hasEvilSorc ? Math.max(1, evilCount) : 1;
    const sorcWays = goodwill * evilwill;
    const estimate = nCr(n, evilCount) * lancelotWays * sorcWays;
    const sampled = estimate > worldCap;

    const evilMasksBySize = masksWithPopcount(n, evilCount);
    const usedEvilMasks = sampled ? sampleArray(evilMasksBySize, Math.max(40, Math.floor(worldCap / (lancelotWays * sorcWays)))) : evilMasksBySize;

    // 每局最多反转 N 次（默认 1 次）。这是信息量的关键：
    // 若不限次数，任何任务结果都能被“被反转了”解释，推断会退化成瞎猜。
    const sorcUses = Math.max(1, Math.min(99, game.sorcUses || 1));
    const singleFlip = sorcUses === 1;

    const MAX_K = Math.min(6, evilCount);

    // lnf[k] = log P(观测结果 | 自然牌面，车上 k 个坏人)
    // lf[k]  = log P(相反结果 | 自然牌面)  —— 用于“这一轮被反转了”的假设
    function missionTable(md) {
      const lnf = new Float64Array(MAX_K + 1);
      const lf = new Float64Array(MAX_K + 1);
      for (let k = 0; k <= MAX_K; k++) {
        if (md.failKnown) {
          // 牌面公开：反转藏不住，直接不允许
          const f = md.failCount;
          if (f > k) { lnf[k] = -Infinity; }
          else {
            const naturalFail = f >= md.req;
            lnf[k] = (naturalFail === md.observedFail)
              ? Math.log(Math.max(1e-12, binomPmf(k, f, md.pFail))) : -Infinity;
          }
          lf[k] = -Infinity;
          continue;
        }
        let pNatFail = 0;
        for (let f = md.req; f <= k; f++) pNatFail += binomPmf(k, f, md.pFail);
        pNatFail = Math.min(1, Math.max(0, pNatFail));
        const pObs = md.observedFail ? pNatFail : (1 - pNatFail);
        lnf[k] = Math.log(Math.max(1e-12, pObs));
        lf[k] = Math.log(Math.max(1e-12, 1 - pObs));
      }
      return { lnf, lf };
    }
    const pEvilYes = opts.pEvilYes != null ? opts.pEvilYes : P_EVIL_YES_ALIGNED;
    const pEvilNo = opts.pEvilNo != null ? opts.pEvilNo : P_EVIL_YES_CLEAN;
    const LOG_PYES_EVIL_ALIGNED = Math.log(pEvilYes);
    const LOG_PNO_EVIL_ALIGNED = Math.log(1 - pEvilYes);
    const LOG_PYES_EVIL_CLEAN = Math.log(pEvilNo);
    const LOG_PNO_EVIL_CLEAN = Math.log(1 - pEvilNo);

    // 好人赞成率按本局实际票型自适应：不同牌桌打法差异很大，
    // 用固定的 0.55 会把"大家都爱投赞成"的局算成“人人都可疑”。
    let yesIn = 0, nIn = 0, yesOut = 0, nOut = 0;
    for (const o of votes) {
      if (o.self) { nIn++; if (o.yes) yesIn++; }
      else { nOut++; if (o.yes) yesOut++; }
    }
    const shrink = (est, cnt, prior, w) => (est * cnt + prior * w) / (cnt + w);
    const pGoodSelf = Math.max(0.55, Math.min(0.97, shrink(nIn ? yesIn / nIn : P_GOOD_YES_SELF, nIn, P_GOOD_YES_SELF, 12)));
    const pGoodOther = Math.max(0.35, Math.min(0.90, shrink(nOut ? yesOut / nOut : P_GOOD_YES_OTHER, nOut, P_GOOD_YES_OTHER, 12)));
    const LOG_PYES_GOOD_SELF = Math.log(pGoodSelf);
    const LOG_PNO_GOOD_SELF = Math.log(1 - pGoodSelf);
    const LOG_PYES_GOOD_OTHER = Math.log(pGoodOther);
    const LOG_PNO_GOOD_OTHER = Math.log(1 - pGoodOther);

    const regimeWeight = REGIME_WEIGHT[opts.regime] != null ? REGIME_WEIGHT[opts.regime] : 1;
    const nextIndex = missions.length + 1;
    const nextSize = missionSize(n, nextIndex);
    const nextFails = failsRequired(n, nextIndex);

    function build(qv) {
      const list = [];
      const tables = missionData.map(missionTable);
      const nMiss = missionData.length;
      const q = qv;
      const logQ = Math.log(Math.max(1e-6, q));
      const log1Q = Math.log(Math.max(1e-6, 1 - q));
      const claimGood = claimList.map(c => claimLogLik(c.claim, false) * regimeWeight);
      const claimEvil = claimList.map(c => claimLogLik(c.claim, true) * regimeWeight);
      const nClaim = claimList.length;

      for (const evil0 of usedEvilMasks) {
        // 我的立场：好人必不在坏人集合，坏人必在
        if (mySide === 'evil') {
          if (selfMask && !(evil0 & selfMask)) continue;
        } else if (selfMask) {
          if (evil0 & selfMask) continue;
        }

        // 梅林：看到的都是坏人；莫德雷德在局时，看不到的人里恰好一个
        if (myRole === 'merlin' && seenMask) {
          if ((evil0 & seenMask) !== seenMask) continue;
          const rest = evil0 & ~seenMask;
          if (mordredInPlay) { if (popcount(rest) !== 1) continue; }
          else { if (rest !== 0) continue; }
        }

        // 坏人认识队友（奥伯伦除外）
        if (mySide === 'evil' && teamMask) {
          if ((evil0 & teamMask) !== teamMask) continue;
        }

        // 派西维尔：两人中恰好一坏
        let ok = true;
        for (const v of percViews) {
          const k = ((v.a & evil0) ? 1 : 0) + ((v.b & evil0) ? 1 : 0);
          if (k !== 1) { ok = false; break; }
        }
        if (!ok) continue;

        const evilBits = bitList(evil0);
        const goodBits = bitList(allMask & ~evil0);
        const redOpts = usePair ? evilBits : [0];
        const blueOpts = usePair ? goodBits : [0];

        for (const red of redOpts) {
          for (const blue of blueOpts) {
            if (usePair && red === blue) continue;
            if (selfMask && (red === selfMask || blue === selfMask)) {
              if (myRole === 'lancelotRed') { if (red !== selfMask) continue; }
              else if (myRole === 'lancelotBlue') { if (blue !== selfMask) continue; }
              else continue;   // 我不是兰斯洛特，就不可能是
            }
            const evilAfter = usePair ? ((evil0 & ~red) | blue) : evil0;

            const goodSorcOpts = (useSorc && hasGoodSorc) ? goodBits : [0];
            const evilSorcOpts = (useSorc && hasEvilSorc) ? evilBits : [0];

            for (let gi = 0; gi < goodSorcOpts.length; gi++) {
              const gs = goodSorcOpts[gi];
              if (gs !== 0 && gs === blue) continue;
              // 我已经有别的角色了，就不可能是术士；反之如果我就是好术士，只能是我
              if (gs !== 0 && selfMask) {
                if (myRole === 'sorcererGood') { if (gs !== selfMask) continue; }
                else if (gs === selfMask) continue;
              }
              for (let ei = 0; ei < evilSorcOpts.length; ei++) {
                const es = evilSorcOpts[ei];
                if (es !== 0 && selfMask) {
                  if (myRole === 'sorcererEvil') { if (es !== selfMask) continue; }
                  else if (es === selfMask) continue;
                }
                // 梅林看到的人以外只剩一个坏人 —— 那必然是莫德雷德，不可能是术士
                if (es !== 0 && myRole === 'merlin' && mordredInPlay && seenMask && !(es & seenMask)) continue;

                let base = 0, forcedLf = null, forcedW = 0, wSum = 0, bad = false, indep = 0, sumExpD = 0;

                for (let i = 0; i < nMiss; i++) {
                  const md = missionData[i];
                  const evilMask = (swapRound !== null && md.index > swapRound) ? evilAfter : evil0;
                  let k = popcount(md.team & evilMask);
                  if (k > MAX_K) k = MAX_K;
                  const tab = tables[i];
                  const lnf = tab.lnf[k];

                  // 反转方向必须是"帮自己人"：好术士救失败、坏术士翻成功；
                  // 且反转倾向取决于共识度：一致通过 → 好术士不想动、坏术士想破坏；分歧大 → 反之。
                  const sGoodOn = gs !== 0 && (md.team & gs) !== 0;
                  const sEvilOn = es !== 0 && (md.team & es) !== 0;
                  const cons = md.cons;
                  const wG = (sGoodOn && !md.observedFail) ? Math.pow(1 - cons, 0.9) : 0;
                  const wE = (sEvilOn && md.observedFail) ? Math.pow(cons, 0.9) : 0;
                  const w = 1 - (1 - wG) * (1 - wE);
                  const canFlip = w > 1e-6;
                  const lf = canFlip ? tab.lf[k] : -Infinity;

                  if (lnf === -Infinity) {
                    if (lf === -Infinity) { bad = true; break; }
                    if (forcedLf !== null) { bad = true; break; }  // 需要两次以上反转
                    forcedLf = lf; forcedW = w;
                    wSum += w;
                  } else {
                    base += lnf;
                    if (canFlip && lf > -Infinity) { sumExpD += w * Math.exp(lf - lnf); wSum += w; }
                  }

                  if (!singleFlip) {
                    const pN = Math.exp(lnf);
                    const pF = canFlip ? Math.exp(lf) : 0;
                    const qEff = q * w;
                    const pMix = (1 - qEff) * pN + qEff * pF;
                    if (pMix <= 0) { bad = true; break; }
                    indep += Math.log(pMix);
                  }
                }
                if (bad) continue;

                let missLL;
                if (!singleFlip) {
                  missLL = indep;
                } else if (forcedLf !== null) {
                  missLL = base + forcedLf + logQ + Math.log(forcedW / Math.max(1e-9, wSum));
                } else if (wSum <= 1e-9) {
                  missLL = base;
                } else {
                  missLL = base + Math.log(Math.max(1e-12, (1 - q) + (q / wSum) * sumExpD));
                }
                let ll = missLL;

                for (let i = 0; i < votes.length; i++) {
                  const o = votes[i];
                  const evilMask = (swapRound !== null && o.round > swapRound) ? evilAfter : evil0;
                  const isEvil = (o.voter & evilMask) !== 0;
                  const evilOnTeam = (o.team & evilMask) !== 0;
                  if (isEvil) {
                    ll += o.yes
                      ? (evilOnTeam ? LOG_PYES_EVIL_ALIGNED : LOG_PYES_EVIL_CLEAN)
                      : (evilOnTeam ? LOG_PNO_EVIL_ALIGNED : LOG_PNO_EVIL_CLEAN);
                  } else {
                    ll += o.yes
                      ? (o.self ? LOG_PYES_GOOD_SELF : LOG_PYES_GOOD_OTHER)
                      : (o.self ? LOG_PNO_GOOD_SELF : LOG_PNO_GOOD_OTHER);
                  }
                }

                for (let i = 0; i < nClaim; i++) {
                  ll += (claimList[i].mask & evil0) ? claimEvil[i] : claimGood[i];
                }

                for (let i = 0; i < nSpeech; i++) {
                  const sp = speechPairs[i];
                  const em = (swapRound !== null && sp.round > swapRound) ? evilAfter : evil0;
                  const idx = ((sp.sm & em) ? 2 : 0) + ((sp.tm & em) ? 1 : 0);
                  ll += sp.accuse ? LOG_ACC[idx] : LOG_DEF[idx];
                }

                const evilNext = (swapRound !== null && nextIndex > swapRound) ? evilAfter : evil0;
                list.push({ evil0, evilAfter, evilNext, red, blue, gs, es, ll });
              }
            }
          }
        }
      }

      // 归一化
      let maxLl = -Infinity;
      for (let i = 0; i < list.length; i++) if (list[i].ll > maxLl) maxLl = list[i].ll;
      if (!isFinite(maxLl)) { list.length = 0; maxLl = 0; }
      let total = 0;
      for (const w of list) { w.w = Math.exp(w.ll - maxLl); total += w.w; }
      const logZ = isFinite(maxLl) && total > 0 ? maxLl + Math.log(total) : -Infinity;
      if (total <= 0) total = 1;
      for (const w of list) w.p = w.w / total;
      return { list, total, logZ };
    }

    const notes = [];
    // 自动估计“这桌的术士有多爱用反转”：比较不同强度下的边际似然，取最像的那个。
    // 搜索空间被抽样时（组合太多）跳过这一步，省一倍以上时间。
    const qCands = singleFlip ? [0.40, 0.85, 0.99] : [0.15, 0.45, 0.80];
    const builds = sampled ? [build(singleFlip ? 0.85 : 0.45)] : qCands.map(qq => build(qq));
    let main = builds[0];
    let qUsed = builds.length > 1 ? qCands[0] : (singleFlip ? 0.85 : 0.45);
    for (let i = 1; i < builds.length; i++) {
      if (builds[i].logZ > main.logZ) { main = builds[i]; qUsed = qCands[i]; }
    }
    if (!main.list.length) {
      notes.push('⚠️ 现有记录与规则冲突（没有任何一种身份分配能解释），请检查队伍、票型或失败卡数。');
      main = build(opts.q); // 仍然为空则退化
    }
    if (!main.list.length) {
      for (const evil0 of usedEvilMasks) main.list.push({ evil0, evilAfter: evil0, evilNext: evil0, red: 0, blue: 0, sorc: 0, ll: 0, p: 1 / usedEvilMasks.length });
    }
    if (sampled) {
      notes.push('ℹ️ 身份组合太多，本次为抽样推算（约 ' + usedEvilMasks.length + ' 组），结论会有约 1~2% 抖动。');
    }

    /* ---- 边缘概率 ---- */
    const worlds = main.list;
    const pEvil = new Array(n).fill(0);
    const pSorcGood = new Array(n).fill(0);
    const pSorcEvil = new Array(n).fill(0);
    const pRed = new Array(n).fill(0);
    const pBlue = new Array(n).fill(0);
    for (const w of worlds) {
      for (let i = 0; i < n; i++) {
        const bit = 1 << i;
        if (w.evil0 & bit) pEvil[i] += w.p;
        if (w.gs && (w.gs & bit)) pSorcGood[i] += w.p;
        if (w.es && (w.es & bit)) pSorcEvil[i] += w.p;
        if (w.red && (w.red & bit)) pRed[i] += w.p;
        if (w.blue && (w.blue & bit)) pBlue[i] += w.p;
      }
    }

    const evilRank = ids.map((id, i) => ({ id, name: nameOf[id], p: pEvil[i], mask: 1 << i }))
      .sort((a, b) => b.p - a.p);

    const topWorlds = (function () {
      const groupSum = new Map();
      const groupBest = new Map();
      for (let i = 0; i < worlds.length; i++) {
        const w = worlds[i];
        groupSum.set(w.evil0, (groupSum.get(w.evil0) || 0) + w.p);
        const b = groupBest.get(w.evil0);
        if (!b || w.p > b.p) groupBest.set(w.evil0, w);
      }
      return Array.from(groupSum.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(function (pair) {
          const mask = pair[0], p = pair[1];
          const best = groupBest.get(mask);
          const idsIn = maskToIds(mask, ids);
          return {
            evil: idsIn,
            names: idsIn.map(id => nameOf[id]),
            p: p,
            sorcerer: best && best.gs ? nameOf[maskToIds(best.gs, ids)[0]] : null,
            sorcererEvil: best && best.es ? nameOf[maskToIds(best.es, ids)[0]] : null,
            red: best && best.red ? nameOf[maskToIds(best.red, ids)[0]] : null,
            blue: best && best.blue ? nameOf[maskToIds(best.blue, ids)[0]] : null,
          };
        });
    })();

    /* ---- 梅林暴露度 ---- */
    const pMerlin = new Array(n).fill(0);
    const merlinTooBig = worlds.length > 15000;
    if (votes.length >= 3 && !merlinTooBig) {
      for (const w of worlds) {
        let norm = 0;
        const wts = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
          const bit = 1 << i;
          if (w.evil0 & bit) continue;
          let s = 0;
          for (const o of votes) {
            if (o.voter !== bit) continue;
            const evilOnTeam = (o.team & w.evil0) !== 0;
            if (!o.yes && evilOnTeam) s += 1;
            else if (o.yes && !evilOnTeam) s += 1;
            else if (!o.yes && !evilOnTeam) s -= 0.55;
            else s -= 0.55;
          }
          wts[i] = Math.exp(opts.beta * s);
          norm += wts[i];
        }
        if (norm <= 0) continue;
        for (let i = 0; i < n; i++) if (wts[i]) pMerlin[i] += w.p * (wts[i] / norm);
      }
    }
    const merlinRank = ids.map((id, i) => ({ id, name: nameOf[id], p: pMerlin[i], evil: pEvil[i] }))
      .filter(x => x.p > 0.001 && x.evil < 0.5)
      .sort((a, b) => b.p - a.p);

    /* ---- 票型统计 ---- */
    const voteStats = ids.map((id, i) => ({ id, name: nameOf[id], yes: 0, no: 0, total: 0, rate: 0, mask: 1 << i }));
    const vsByMask = {};
    voteStats.forEach(v => { vsByMask[v.mask] = v; });
    for (const o of votes) {
      const v = vsByMask[o.voter];
      if (!v) continue;
      if (o.yes) v.yes++; else v.no++;
      v.total++;
    }
    voteStats.forEach(v => { v.rate = v.total ? v.yes / v.total : 0; });

    /* ---- 发言统计 ---- */
    const speech = { accuseOut: {}, accuseIn: {}, defendOut: {}, defendIn: {}, claims, texts: (game.speeches || []).slice() };
    ids.forEach(id => { speech.accuseOut[id] = []; speech.accuseIn[id] = []; speech.defendOut[id] = []; speech.defendIn[id] = []; });
    for (const s of (game.speeches || [])) {
      const targets = s.targets || [];
      if (s.kind === 'accuse') {
        for (const t of targets) {
          if (speech.accuseOut[s.speaker]) speech.accuseOut[s.speaker].push(t);
          if (speech.accuseIn[t]) speech.accuseIn[t].push(s.speaker);
        }
      } else if (s.kind === 'defend') {
        for (const t of targets) {
          if (speech.defendOut[s.speaker]) speech.defendOut[s.speaker].push(t);
          if (speech.defendIn[t]) speech.defendIn[t].push(s.speaker);
        }
      }
    }

    /* ---- 推荐阵容 ---- */
    // 先用边缘概率粗排（O(组合数)），再对前若干名做精确计算（O(世界数)），避免组合×世界爆炸
    const pFailNext = (evilWins >= 2) ? 0.95 : (nextFails >= 2 ? 0.92 : (nextIndex === 1 ? 0.72 : 0.82));
    const bitsArr = ids.map((id, i) => 1 << i);

    function roughScore(mask) {
      let s = 0;
      for (let i = 0; i < n; i++) if (mask & (1 << i)) s += pEvil[i];
      return s;
    }
    function exactTeam(mask) {
      let pClean = 0, expFails = 0;
      for (const w of worlds) {
        const k = popcount(mask & w.evilNext);
        if (k === 0) pClean += w.p;
        expFails += w.p * k * pFailNext;
      }
      return { mask, pClean, expFails };
    }

    const roughTeams = combinations(bitsArr, nextSize).map(t => {
      const mask = t.reduce((a, b) => a | b, 0);
      return { mask, s: roughScore(mask) };
    }).sort((a, b) => a.s - b.s);

    const teamCands = roughTeams.slice(0, 40).map(x => exactTeam(x.mask))
      .sort((a, b) => (b.pClean - a.pClean) || (a.expFails - b.expFails));

    const suggestions = [];
    for (let i = 0; i < teamCands.length && suggestions.length < 3; i++) {
      const c = teamCands[i];
      suggestions.push({
        tag: ['稳健', '次优', '备选'][suggestions.length],
        team: maskToIds(c.mask, ids),
        pClean: c.pClean,
        expFails: c.expFails,
      });
    }

    // 试探阵容：把最可疑的人塞进"其余人最优"的队伍
    const topSuspect = evilRank.filter(e => e.id !== game.selfId)[0];
    if (topSuspect && nextSize > 1) {
      const rest = bitsArr.filter(m => m !== topSuspect.mask);
      const sub = combinations(rest, nextSize - 1).map(t => {
        const mask = t.reduce((a, b) => a | b, 0);
        return { mask, s: roughScore(mask) };
      }).sort((a, b) => a.s - b.s).slice(0, 12);
      let best = null;
      for (const c of sub) {
        const e = exactTeam(c.mask);
        if (!best || e.pClean > best.pClean) best = e;
      }
      if (best) {
        const tm = best.mask | topSuspect.mask;
        const dup = suggestions.some(s => s.team.length && s.team.map(id => maskOf[id]).reduce((a, b) => a | b, 0) === tm);
        if (!dup) {
          const e = exactTeam(tm);
          suggestions.push({
            tag: '试探', team: maskToIds(tm, ids),
            pClean: e.pClean, expFails: e.expFails, testTarget: topSuspect.id,
          });
        }
      }
    }

    /* ---- 角色推断 ---- */
    const roleGuess = {
      sorcerer: (useSorc && hasGoodSorc) ? rankBy(pSorcGood, ids, nameOf) : [],
      sorcererEvil: (useSorc && hasEvilSorc) ? rankBy(pSorcEvil, ids, nameOf) : [],
      red: usePair ? rankBy(pRed, ids, nameOf) : [],
      blue: usePair ? rankBy(pBlue, ids, nameOf) : [],
    };

    /* ---- 稳健性区间 ---- */
    const band = {};
    if (opts.variants) {
      for (let i = 0; i < n; i++) {
        const bit = 1 << i;
        let lo = 1, hi = 0;
        for (let b = 0; b < builds.length; b++) {
          const v = pEvilOf(builds[b].list, bit, builds[b].total);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        band[ids[i]] = [Math.min(lo, pEvil[i]), Math.max(hi, pEvil[i])];
      }
    } else {
      for (let i = 0; i < n; i++) band[ids[i]] = [pEvil[i], pEvil[i]];
    }

    /* ---- 证据链 ---- */
    const evidence = {};
    const suspects = evilRank.slice(0, 2);
    for (const s of suspects) {
      evidence[s.id] = explainPlayer(s.mask, worlds, missionData, votes, ids, nameOf);
    }

    /* ---- 矛盾检测 ---- */
    const contradictions = [];
    const claimGroups = {};
    for (const pid in claims) {
      const c = claims[pid];
      if (c.claim === 'merlin' || c.claim === 'percival') (claimGroups[c.claim] = claimGroups[c.claim] || []).push(pid);
    }
    for (const role in claimGroups) {
      if (claimGroups[role].length >= 2) {
        contradictions.push({
          type: 'dup-claim',
          text: claimGroups[role].map(id => nameOf[id]).join('、') + ' 都声称自己是' + ROLES[role].label +
            '，其中至少 ' + (claimGroups[role].length - 1) + ' 人在说谎。',
        });
      }
    }
    for (const v of percViews) {
      const a = pEvil[idxOf[maskToIds(v.a, ids)[0]]];
      const b = pEvil[idxOf[maskToIds(v.b, ids)[0]]];
      if (a < 0.15 && b < 0.15) {
        contradictions.push({ type: 'perc-both-good', text: '派西维尔报的两人都不像坏人（一梅林一莫甘娜本应一好一坏）。' });
      }
    }

    /* ---- 建议文案 ---- */
    if (sorcEnabled) {
      const who = hasGoodSorc && hasEvilSorc ? '好术士 + 坏术士' : (hasGoodSorc ? '好术士' : '坏术士');
      const act = qUsed <= 0.2 ? '低' : (qUsed <= 0.5 ? '中' : '高');
      notes.push('本局有' + who + '：任务结果可能被反转。从你的记录看，这桌的反转活跃度约「' + act + '」，' +
        '所以「成功」不等于清白、「失败」也不一定有人上车。');
    }
    if (hasSwap) {
      notes.push(swapRound === null
        ? '红蓝兰斯洛特还没互换：互换之后，之前"洗干净"的人可能变成坏人，别把他当铁好人。'
        : '红蓝兰斯洛特已在第 ' + swapRound + ' 轮后互换，本轮起两人的阵营对调。');
    }
    if (goodWins === 2 && evilWins < 2) notes.push('好人已 2 胜，本轮成功即取胜：不要冒险试人，上"干净概率"最高的阵容。');
    if (evilWins === 2) notes.push('坏人已 2 胜，这是输不起的一轮：宁可保守，也别让可疑的人混进队伍。');
    if (nextFails >= 2) notes.push('第 4 轮（7 人以上）要 2 张失败卡才判负 —— 队里最多 1 个坏人就算成功。');
    if (!completed.length) notes.push('还没有任何任务结果，目前只能靠票型猜；先记完第 1 轮，准确度会明显上升。');
    if (topSuspect && topSuspect.p > 0.6) {
      notes.push('最大嫌疑人 ' + topSuspect.name + '（' + Math.round(topSuspect.p * 100) + '%），队伍里出现他时失败风险显著上升。');
    }
    if (merlinRank.length && merlinRank[0].p > 0.45 && votes.length >= 8) {
      notes.push('从投票看 ' + merlinRank[0].name + ' 最像梅林（' + Math.round(merlinRank[0].p * 100) + '%）——坏人的刺客会盯他；好人别在发言里点他。');
    }
    if (votes.length > 0 && votes.length < 6) notes.push('票型样本还很少（' + votes.length + ' 票），把每次提案的赞成/反对都记下来会准很多。');
    if (bandStable(band, n)) notes.push('结论比较稳：即使术士完全不用/完全必用，排名也不变。');
    else if (opts.variants && Object.keys(band).length) notes.push('结论对"术士怎么打"很敏感（见上面的区间），这种局面别把概率当定论。');

    /* ---- 结论可信度 & 下一步建议 ---- */
    const margin = evilRank.length > 1 ? (evilRank[0].p - evilRank[1].p) : 1;
    const info = completed.length * 2 + votes.length * 0.25 + (game.speeches || []).length * 0.5;
    let confidence = 'low';
    if (info >= 8 && (margin >= 0.15 || evilRank[0].p >= 0.75)) confidence = 'high';
    else if (info >= 3) confidence = 'mid';

    let advice = null;
    const voteCoverage = votes.length / Math.max(1, completed.length * n);
    if (!completed.length) advice = '先记完第 1 轮（谁上车 + 每人票 + 结果），信息量最大。';
    else if (voteCoverage < 0.6) advice = '票还没记全：把每轮每个人的赞成/反对都补上。票型仍是最硬的证据，补齐之后再靠发言微调。';
    else if (!(game.speeches || []).length) advice = '一条发言都没记：谁踩谁保已经能参与推断了，记两三条会更准。';
    else if (confidence === 'low') advice = '信息还不足以拉开差距，再看一轮。';

    return {
      ok: true,
      n, evilCount, roles, sorcSide, hasGoodSorc, hasEvilSorc, hasSwap, swapRound,
      sideCounts: sc,
      myRole, mySide, mordredInPlay,
      sorcActivity: qUsed,
      confidence, advice,
      mode: { sampled },
      nameOf, players,
      score: { good: goodWins, evil: evilWins + rejectedRounds, rejectedRounds },
      nextMission: { index: nextIndex, size: nextSize, failsRequired: nextFails },
      evilRank, topWorlds, merlinRank, voteStats, speech,
      roleGuess, band, evidence,
      suggestions, contradictions, notes,
      sampleCounts: { missions: completed.length, votes: votes.length, speeches: (game.speeches || []).length },
      _pFailNext: pFailNext,
    };
  }

  /* ==================== 辅助 ==================== */

  function nCr(n, k) {
    if (k < 0 || k > n) return 0;
    let r = 1;
    for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1);
    return Math.round(r);
  }

  const _maskCache = {};
  function masksWithPopcount(n, k) {
    const key = n + '_' + k;
    if (_maskCache[key]) return _maskCache[key];
    const list = [];
    for (let m = 0; m < (1 << n); m++) if (popcount(m) === k) list.push(m);
    _maskCache[key] = list;
    return list;
  }

  function bitList(mask) {
    const out = [];
    for (let i = 0; mask; i++, mask >>= 1) if (mask & 1) out.push(1 << i);
    return out;
  }

  function maskToIds(mask, ids) {
    const out = [];
    for (let i = 0; i < ids.length; i++) if (mask & (1 << i)) out.push(ids[i]);
    return out;
  }

  function sampleArray(arr, count) {
    if (arr.length <= count) return arr;
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = copy[i]; copy[i] = copy[j]; copy[j] = t;
    }
    return copy.slice(0, count);
  }

  function rankBy(arr, ids, nameOf) {
    return ids.map((id, i) => ({ id, name: nameOf[id], p: arr[i] }))
      .filter(x => x.p > 0.001)
      .sort((a, b) => b.p - a.p);
  }

  function pEvilOf(list, mask, total) {
    let s = 0;
    for (const w of list) if (w.evil0 & mask) s += w.p;
    return s;
  }

  function bandStable(band, n) {
    const keys = Object.keys(band);
    if (keys.length < n) return false;
    for (const k of keys) if (band[k][1] - band[k][0] > 0.35) return false;
    return true;
  }

  /**
   * 解释某人为啥可疑：比较「他是坏人」与「他是好人」两种情况下，
   * 各轮任务的平均坏人数差异 —— 差异大的那几轮就是关键证据。
   */
  function explainPlayer(mask, worlds, missionData, votes, ids, nameOf) {
    let wE = 0, wG = 0;
    const sumE = new Array(missionData.length).fill(0);
    const sumG = new Array(missionData.length).fill(0);
    let yesOnFailE = 0, yesOnFailG = 0, noOnOkE = 0, noOnOkG = 0;

    for (const w of worlds) {
      const isE = (w.evil0 & mask) !== 0;
      if (isE) wE += w.p; else wG += w.p;
      for (let i = 0; i < missionData.length; i++) {
        const k = popcount(missionData[i].team & w.evil0);
        if (isE) sumE[i] += w.p * k; else sumG[i] += w.p * k;
      }
      for (const o of votes) {
        if (o.voter !== mask) continue;
        const evilOnTeam = (o.team & w.evil0) !== 0;
        if (isE) { if (o.yes && evilOnTeam) yesOnFailE += w.p; if (!o.yes && !evilOnTeam) noOnOkE += w.p; }
        else { if (o.yes && evilOnTeam) yesOnFailG += w.p; if (!o.yes && !evilOnTeam) noOnOkG += w.p; }
      }
    }

    const out = { missions: [], votes: [], wE, wG };
    for (let i = 0; i < missionData.length; i++) {
      const a = wE > 0 ? sumE[i] / wE : 0;
      const b = wG > 0 ? sumG[i] / wG : 0;
      // support > 0 表示这条记录更符合"他是坏人"
      const support = missionData[i].observedFail ? (a - b) : (b - a);
      out.missions.push({ index: missionData[i].index, delta: a - b, support, kE: a, kG: b, observedFail: missionData[i].observedFail });
    }
    out.missions.sort((x, y) => Math.abs(y.support) - Math.abs(x.support));
    return out;
  }

  /* ==================== 文本报告 ==================== */

  function pct(x) { return Math.round((x || 0) * 100) + '%'; }
  function bar(p) {
    const k = Math.round(Math.max(0, Math.min(1, p || 0)) * 10);
    return '█'.repeat(k) + '░'.repeat(10 - k);
  }

  function buildTextReport(game, res) {
    if (!res || !res.ok) return '暂无可分析的数据。';
    const nameOf = res.nameOf;
    const L = [];
    const NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
    let sec = 0;
    function head(t) { L.push(''); L.push(NUM[sec] + '、' + t); sec++; }

    L.push('【阿瓦隆 · 局势分析】');
    L.push('比分：好人 ' + res.score.good + ' : ' + res.score.evil + ' 坏人' +
      (res.score.rejectedRounds ? '（含 ' + res.score.rejectedRounds + ' 轮流局）' : ''));
    L.push('配置：' + roleSummary(res.roles));
    L.push('下一轮：第 ' + res.nextMission.index + ' 轮，需要 ' + res.nextMission.size + ' 人上车' +
      (res.nextMission.failsRequired > 1 ? '，失败 2 张才判定失败' : '，失败 1 张即失败'));

    head('可疑度排名');
    res.evilRank.forEach((e, i) => {
      const b = res.band && res.band[e.id];
      const bandTxt = (b && b[1] - b[0] > 0.05) ? '（区间 ' + pct(b[0]) + '~' + pct(b[1]) + '）' : '';
      L.push('  ' + (i + 1) + '. ' + e.name + '  ' + pct(e.p) + '  ' + bar(e.p) + bandTxt);
    });

    head('最可能的坏人组合');
    res.topWorlds.slice(0, 3).forEach((w, i) => {
      let extra = '';
      if (w.sorcerer) extra += ' / 术士:' + w.sorcerer;
      if (w.red) extra += ' / 红:' + w.red + ' 蓝:' + w.blue;
      L.push('  ' + '①②③④⑤'[i] + ' ' + w.names.join(' + ') + '  ' + pct(w.p) + extra);
    });

    if (res.roleGuess && (res.roleGuess.sorcerer.length || res.roleGuess.red.length)) {
      head('角色推断');
      if (res.roleGuess.sorcerer.length) {
        L.push('  术士：' + res.roleGuess.sorcerer.slice(0, 3).map(x => x.name + ' ' + pct(x.p)).join('，'));
      }
      if (res.roleGuess.red.length) {
        L.push('  红兰斯洛特：' + res.roleGuess.red.slice(0, 2).map(x => x.name + ' ' + pct(x.p)).join('，'));
        L.push('  蓝兰斯洛特：' + res.roleGuess.blue.slice(0, 2).map(x => x.name + ' ' + pct(x.p)).join('，'));
      }
    }

    head('推荐上车');
    res.suggestions.forEach(s => {
      L.push('  [' + s.tag + '] ' + s.team.map(id => nameOf[id]).join('、') +
        '  干净概率 ' + pct(s.pClean) + '，预计失败卡 ' + s.expFails.toFixed(2) + ' 张');
    });

    head('票型速览');
    const voted = res.voteStats.filter(v => v.total > 0);
    if (voted.length) voted.forEach(v => L.push('  · ' + v.name + '：赞成 ' + v.yes + ' / 反对 ' + v.no + '（赞成率 ' + pct(v.rate) + '）'));
    else L.push('  （还没有记录票型）');

    head('关键证据');
    const ev = res.evidence && res.evidence[res.evilRank[0].id];
    if (ev && ev.missions.length) {
      L.push('  为什么 ' + res.evilRank[0].name + ' 最可疑：');
      ev.missions.slice(0, 3).forEach((m) => {
        if (Math.abs(m.support) < 0.12) return;
        L.push('   · 第 ' + m.index + ' 轮：如果他是坏人，那支队伍平均有 ' +
          m.kE.toFixed(2) + ' 个坏人；如果他是好人只有 ' + m.kG.toFixed(2) + ' 个' +
          (m.support > 0 ? '（支持他是坏人）' : '（反倒支持他是好人）'));
      });
    } else {
      L.push('  （信息还不够，多记两轮）');
    }

    if (res.contradictions.length) {
      head('矛盾点');
      res.contradictions.forEach(c => L.push('  ! ' + c.text));
    }

    head('建议');
    res.notes.forEach(t => L.push('  · ' + t));

    L.push('');
    L.push('—— 由「阿瓦隆分析台」生成');
    return L.join('\n');
  }

  /* ==================== AI 提示词 ==================== */

  function buildAIPrompt(game, res) {
    if (!res || !res.ok) return '';
    const nameOf = res.nameOf;
    const data = {
      人数: res.n,
      角色配置: roleSummary(res.roles),
      比分: '好人' + res.score.good + '-坏人' + res.score.evil,
      兰斯洛特互换: res.swapRound === null ? '未互换' : ('第' + res.swapRound + '轮后互换'),
      下一轮: { 轮次: res.nextMission.index, 上车人数: res.nextMission.size, 需要失败卡: res.nextMission.failsRequired },
      玩家: res.evilRank.map(e => ({ 名字: e.name, 坏人概率: pct(e.p) })),
      任务记录: (game.missions || []).map(m => ({
        轮次: m.index,
        结果: m.outcome,
        失败卡: (m.failCount === null || m.failCount === undefined) ? '未知' : m.failCount,
        提案: (m.attempts || []).map(a => ({
          队伍: (a.team || []).map(id => nameOf[id]),
          是否通过: !!a.approved,
          票型: Object.keys(a.votes || {}).map(pid => nameOf[pid] + ':' + a.votes[pid]),
        })),
      })),
      发言: (game.speeches || []).map(s => ({
        说话人: nameOf[s.speaker], 类型: s.kind,
        对象: (s.targets || []).map(id => nameOf[id]),
        身份声明: s.claim || '', 内容: s.text || '',
      })),
    };
    const parts = [];
    parts.push('你在帮我分析一局《阿瓦隆》。下面是我记录的全部客观信息，请基于这些信息做策略分析。');
    parts.push('');
    parts.push('注意：本局使用了扩展角色——术士可以把整车任务结果反转，红蓝兰斯洛特会互换阵营。');
    parts.push('所以"任务成功"不等于队伍干净，"任务失败"也不一定有坏人上车，请把这两种可能都考虑进去。');
    parts.push('');
    parts.push('要求：');
    parts.push('1. 先用 3 句话给出局势判断（当前谁最可疑、这一轮该怎么打）。');
    parts.push('2. 给 2 套上车方案：一套稳健（求过），一套试探（求信息），说明各自代价。');
    parts.push('3. 指出记录里可能被忽略的关键信息（比如某张票很反常、某轮结果只能用什么假设解释）。');
    parts.push('4. 如果我是好人，告诉我这一轮该说什么、不该说什么；如果我是坏人，告诉我怎么伪装。');
    parts.push('5. 每个结论都要引用上面的具体数据，不要空泛套话。');
    parts.push('');
    parts.push('数据如下（JSON）：');
    parts.push(JSON.stringify(data, null, 2));
    return parts.join('\n');
  }

  return {
    ROLES, ROLE_ORDER, PRESETS, TEAM_SIZES,
    buildRoles, sideCounts, roleSummary, presetEvilCount,
    missionSize, failsRequired, combinations,
    defaultGame, analyze, buildTextReport, buildAIPrompt,
  };
});
