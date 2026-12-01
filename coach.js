/*!
 * coach.js — 阿瓦隆「教练」
 *
 * 输入：对局记录 + 引擎分析结果 + 你的角色
 * 输出：这一把该怎么打 —— 目标、你手上有什么信息、这一轮投什么票、带谁、说什么话、有什么风险。
 *
 * 设计原则：
 *   1. 只基于"你真正知道的信息"给建议（梅林看到的人 ≠ 模型猜的人）
 *   2. 每条建议都给理由，不喂空话
 *   3. 发言模板按局势可变，不是背课文
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AvalonCoach = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==================== 角色手册 ==================== */

  const PLAYBOOK = {
    merlin: {
      label: '梅林',
      side: 'good',
      goal: '帮好人拿下 3 次任务；同时活到游戏结束（坏人赢时会刺杀你，你就白赢了）',
      info: '你看得见除莫德雷德以外的所有坏人。',
      core: '梅林的死因几乎从来不是"不知道"，而是"让人看出来了"。',
      dos: [
        '用别人的嘴说你的结论：先让忠臣或派西维尔开口，你只补一句「我也这么觉得」。',
        '把「我知道」包装成「我怀疑」：永远给一个可观察的理由（某张票、某次保人、某轮反常）。',
        '允许自己错一次：前两轮故意跟一张"看起来错"的票，后面才好带队。',
        '第 3 轮和第 5 轮才是发力点，前两轮的主要任务是"看起来像个普通好人"。',
        '找莫德雷德：你看不到他，所以他一定在你"看不见"的人里——盯那种任务结果和投票完全不匹配的人。',
      ],
      donts: [
        '不要第一轮就把坏人全网排除，太干净了。',
        '不要每一票都投得分毫不差（100% 命中 = 自曝）。',
        '不要在没有铺垫时突然改口，改口一定要挂一个"新证据"。',
        '不要公开说你看到了谁——除非这轮不赢就结束了。',
      ],
      lines: [
        '我这轮不太想带 X，他上一轮的票有点问题。',
        '我不太确定，但我更愿意跟 A 的车，理由是他前面几票逻辑是通的。',
        '如果这轮再失败，我建议下一轮换个方向，别在同一个组合上耗。',
        '我承认我这票可能是错的，但我现在只能这么判断。',
      ],
    },

    percival: {
      label: '派西维尔',
      side: 'good',
      goal: '保住真梅林，帮好人赢',
      info: '你看到两个人，其中一个是梅林、一个是莫甘娜，但分不清。',
      core: '你最好的掩护不是"两个都保"，而是"对两个人的怀疑程度差不多"。',
      dos: [
        '对两人保持一致态度：绝不能对其中一个特别维护，那是给刺客指路。',
        '高级打法：对两人都表示"有点怀疑"，反而最安全。',
        '用投票掩护：梅林反对的队你也反对，但理由要想成自己的（票型、直觉、上一轮表现）。',
        '分辨真假：真梅林的行为应该和任务结果对得上（他反对的队确实出问题）；莫甘娜会故意模仿，往往用力过猛。',
        '后期如果判断出真梅林被盯上，可以考虑"假装自己是梅林"替他接刀。',
      ],
      donts: [
        '不要"两个都保"——老手一眼就看出来。',
        '不要对其中一个人说"我信你"，私聊也不行。',
        '不要在关键轮次突然只反对其中一个人的队伍。',
      ],
      lines: [
        '这两个人里我觉得有一个在演，但我现在分不出来，所以这轮我谁的队都不想上。',
        '我这轮不太想带 A，但这不代表我信 B。',
        '我更关心的是"这队能不能过"，身份的事后面再说。',
      ],
    },

    loyal: {
      label: '亚瑟的忠臣',
      side: 'good',
      goal: '帮好人赢；顺带给梅林挡刀',
      info: '你和普通好人一样，没有任何额外信息。',
      core: '你的价值不是"算得准"，是"敢说话"——你是梅林最好的挡箭牌。',
      dos: [
        '观察谁的信息明显超出公开信息 → 那大概率是梅林。',
        '替他说出来：他不敢反对的队你先反对；他想保的人你先保。',
        '主动对最可疑的人开火，把火力引到自己身上。',
        '关键轮次主动背一次锅（投一张看起来错的票），让刺客以为你不是梅林。',
      ],
      donts: [
        '不要表现得太聪明——你会被当成梅林刺掉，真正输的是好人。',
        '不要把"我信 X"说得太死，万一 X 是坏人，你会被连坐。',
      ],
      lines: [
        '我先说：这队我不投，理由是我觉得 X 有问题。',
        '如果这轮失败，我建议下轮带上 Y 试试，别再重复同一个组合。',
        '我不确定谁是坏人，但我知道这队里有个人不对劲。',
      ],
    },

    morgana: {
      label: '莫甘娜',
      side: 'evil',
      goal: '让坏人赢；核心任务是把派西维尔和梅林搅乱',
      info: '你认识除奥伯伦外的所有坏人；派西维尔会把你当成梅林。',
      core: '你的价值不是"上车做任务"，是"演得像梅林"。',
      dos: [
        '适度表现"精准"，但要有破绽——太准会被当成真梅林，派西维尔会去保错人。',
        '刻意和真梅林"对着来"一两次，让派西维尔分不清。',
        '关键轮次投票要"看起来为好人着想"。',
      ],
      donts: ['不要全程装死，那样派西维尔反而会锁定另一个。', '不要和自己的队友同时表现得太默契。'],
      lines: ['我总觉得这队不太对，但说不上来。', '我更想跟另一队的车。'],
    },

    assassin: {
      label: '刺客',
      side: 'evil',
      goal: '让坏人赢；赢了之后刺杀梅林',
      info: '你认识除奥伯伦外的所有坏人。你还有最后一刀。',
      core: '你的胜负手不在任务，在"记得住每个人的反常"。',
      dos: [
        '每轮记一个"说话最精准"的人，最后那刀就是他的。',
        '别过早暴露：你越像普通好人，最后一刀越致命。',
        '后期可以故意误导，让大家把"像梅林的人"往错的方向推。',
      ],
      donts: ['不要在前期为了秀操作去精准踩坏人（等于自曝）。'],
      lines: ['我觉得 X 刚才那句话不像好人说的。'],
    },

    mordred: {
      label: '莫德雷德',
      side: 'evil',
      goal: '让坏人赢',
      info: '你认识队友；关键是——梅林看不见你。',
      core: '你是全场容错率最高的人，可以更激进地上车做任务。',
      dos: [
        '大胆上车：梅林没法指名你，只能靠推理，你有天然护盾。',
        '可以在关键轮次承担"做掉任务"的角色。',
        '别浪费这个优势去装死。',
      ],
      donts: ['不要因为"看不见"就肆无忌惮——派西维尔和忠臣照样能靠票型读你。'],
      lines: ['我觉得这队没问题，可以过。'],
    },

    oberon: {
      label: '奥伯伦',
      side: 'evil',
      goal: '让坏人赢',
      info: '你不认识队友，队友也不认识你（你仍然属于坏人）。',
      core: '你最大的风险不是好人，是队友误伤你。',
      dos: [
        '表现要更像好人：该反对坏人的队就反对，别硬挺。',
        '做任务时挑"队友不在的车"下手，避免和队友撞车。',
      ],
      donts: ['不要一直护着某个坏人——你不知道他是不是你队友，容易护错。'],
      lines: ['我也觉得这队有问题。'],
    },

    minion: {
      label: '莫德雷德的爪牙',
      side: 'evil',
      goal: '让坏人赢',
      info: '你认识除奥伯伦外的所有坏人。',
      core: '跟着队友的节奏走，别抢戏。',
      dos: ['队友反对的你就反对，保持一致。', '关键轮次补刀。'],
      donts: ['不要自作主张带节奏，容易暴露整个坏阵营。'],
      lines: ['我跟大家的判断。'],
    },

    sorcererGood: {
      label: '好术士',
      side: 'good',
      goal: '帮好人赢；用"反转"把本该失败的任务救回来',
      info: '你没有额外视野，但你能反转整车结果。',
      core: '你的价值是一次"翻盘"，但翻错了就是帮坏人。',
      dos: [
        '只在你确信这队里有坏人时考虑反转——猜错的话，你会把成功变成失败。',
        '反转之后局面会变得"解释不清"，这对好人其实有利：坏人也怕被查。',
      ],
      donts: ['不要在"大家都觉得这队干净"的时候反转，那等于自曝。'],
      lines: ['这轮结果我觉得有点反常。'],
    },

    sorcererEvil: {
      label: '坏术士',
      side: 'evil',
      goal: '让坏人赢',
      info: '你认识除奥伯伦外的所有坏人；你能反转整车结果。',
      core: '把一个"本该成功"的任务翻掉，比直接投失败更阴。',
      dos: ['挑那种"大家都觉得能过"的队伍翻，收益最大。', '翻完要装作惊讶，别急着解释。'],
      donts: ['不要在队伍本来就会失败的时候翻（等于把成功送给好人）。'],
      lines: ['这轮结果不对劲，是不是有人在搞事？'],
    },

    lancelotBlue: {
      label: '蓝兰斯洛特',
      side: 'good',
      goal: '先当好好人，互换后要立刻切换思路',
      info: '你和红兰斯洛特会在某个时刻互换阵营。',
      core: '互换前你是好人，互换后你是坏人——提前布局很重要。',
      dos: ['互换前尽量积累"好人信用"。', '互换后别急着翻脸，先装一阵。'],
      donts: ['不要提前暴露自己是兰斯洛特。'],
      lines: ['这队我觉得可以。'],
    },

    lancelotRed: {
      label: '红兰斯洛特',
      side: 'evil',
      goal: '先当坏人，互换后变成好人',
      info: '你和蓝兰斯洛特会互换阵营。',
      core: '互换前你是坏人，互换后你要立刻开始帮好人。',
      dos: ['互换前别把坏事做太绝，留点余地。', '互换后立刻转向，用之前的信用带节奏。'],
      donts: ['不要让别人提前猜到互换时间点。'],
      lines: ['这队我不太想上。'],
    },
  };

  /* ==================== 工具 ==================== */

  function pct(x) { return Math.round((x || 0) * 100) + '%'; }

  function roleOf(game) {
    const k = game && game.myRole;
    return (k && PLAYBOOK[k]) ? k : null;
  }

  function nameOf(game, id) {
    const p = (game.players || []).find(x => x.id === id);
    return p ? p.name : '?';
  }

  /* ---- 票型一致率 ---- */
  function voteVectors(game) {
    const by = {};
    for (const p of game.players || []) by[p.id] = {};
    for (const m of game.missions || []) {
      (m.attempts || []).forEach((a, ai) => {
        const key = m.index + '-' + ai;
        const votes = a.votes || {};
        for (const pid in votes) {
          if (votes[pid] === 'yes' || votes[pid] === 'no') by[pid][key] = votes[pid];
        }
      });
    }
    return by;
  }

  function computeDuos(game) {
    const vec = voteVectors(game);
    const ids = Object.keys(vec);
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j];
        const keys = Object.keys(vec[a]).filter(k => vec[b][k]);
        if (keys.length < 4) continue;
        let same = 0;
        for (const k of keys) if (vec[a][k] === vec[b][k]) same++;
        const rate = same / keys.length;
        if (rate >= 0.75) out.push({ a, b, rate, shared: keys.length });
      }
    }
    return out.sort((x, y) => y.rate - x.rate).slice(0, 4);
  }

  /* ---- 言行矛盾：说了他坏，却给他投赞成 ---- */
  function computeConflicts(game) {
    const out = [];
    const accuses = [];
    for (const s of game.speeches || []) {
      if (s.kind === 'accuse') {
        for (const t of s.targets || []) accuses.push({ by: s.speaker, target: t, round: s.round || 1 });
      }
    }
    for (const a of accuses) {
      for (const m of game.missions || []) {
        if (m.index < a.round) continue;
        for (const att of m.attempts || []) {
          if ((att.team || []).indexOf(a.target) < 0) continue;
          const v = (att.votes || {})[a.by];
          if (v === 'yes') {
            out.push({
              by: a.by, target: a.target, round: m.index,
              text: nameOf(game, a.by) + ' 说过 ' + nameOf(game, a.target) + ' 有问题，却在第 ' +
                m.index + ' 轮给他的队伍投了赞成',
            });
          }
        }
      }
    }
    return out;
  }

  /* ---- 每个人的行为画像 ---- */
  function computeReads(game, res) {
    const duos = computeDuos(game);
    const duoMap = {};
    for (const d of duos) {
      duoMap[d.a] = duoMap[d.a] || d;
      duoMap[d.b] = duoMap[d.b] || d;
    }
    const failOnTeam = {};
    for (const m of game.missions || []) {
      if (m.outcome !== 'fail') continue;
      const t = (m.attempts || []).find(a => a.approved);
      const team = t ? (t.team || []) : [];
      for (const id of team) failOnTeam[id] = (failOnTeam[id] || 0) + 1;
    }
    const accusedIn = {};
    for (const s of game.speeches || []) {
      if (s.kind !== 'accuse') continue;
      for (const t of s.targets || []) accusedIn[t] = (accusedIn[t] || 0) + 1;
    }

    return res.evilRank.map(e => {
      const tags = [];
      const vs = res.voteStats.find(v => v.id === e.id);
      if (e.id === game.selfId) tags.push('你');
      if (e.p >= 0.6) tags.push('重点怀疑');
      if (e.p <= 0.15) tags.push('相对干净');
      if (vs && vs.total >= 3 && vs.rate <= 0.35) tags.push('爱投反对');
      if (vs && vs.total >= 3 && vs.rate >= 0.9) tags.push('几乎不反对');
      if ((failOnTeam[e.id] || 0) >= 2) tags.push('多次在失败车上');
      if ((accusedIn[e.id] || 0) >= 2) tags.push('被多人踩');
      if (duoMap[e.id]) {
        const d = duoMap[e.id];
        const other = d.a === e.id ? d.b : d.a;
        tags.push('与 ' + nameOf(game, other) + ' 票型一致 ' + pct(d.rate));
      }
      return { id: e.id, name: e.name, p: e.p, tags: tags, voteRate: vs ? vs.rate : null };
    });
  }

  /* ==================== 局势判断 ==================== */

  function situationOf(game, res) {
    const round = res.nextMission.index;
    const score = res.score;
    let phase = 'early', stance = 'normal', headline = '';

    if (score.evil >= 2) { phase = 'matchpoint'; stance = 'must-win'; }
    else if (score.good >= 2) { phase = 'close'; stance = 'protect'; }
    else if (round >= 3) { phase = 'mid'; stance = 'normal'; }

    if (stance === 'must-win') headline = '输不起的一轮：宁可保守，也别让可疑的人混进来。';
    else if (stance === 'protect') headline = '再赢一次就拿下了：不要冒险试人，上最干净的队。';
    else if (round === 1) headline = '开局：先建立"正常人"形象，别急着证明自己聪明。';
    else headline = '中盘：开始用票型和失败轮次锁定 2~3 个嫌疑人。';

    return {
      round,
      needFails: res.nextMission.failsRequired,
      size: res.nextMission.size,
      score,
      phase, stance, headline,
    };
  }

  /* ==================== 角色专属行动 ==================== */

  function goodVoteAdvice(game, res, sit) {
    const danger = res.evilRank.filter(e => e.p >= 0.55).slice(0, 3).map(e => e.name);
    const safe = res.evilRank.filter(e => e.p <= 0.2).slice(0, 3).map(e => e.name);
    return {
      rec: danger.length ? '遇到含「' + danger.join('、') + '」的队伍就投反对' : '这一轮没有明显可疑目标，跟着最干净的队走',
      why: (danger.length
        ? '这几个人是目前模型里最可疑的（' + danger.join(' / ') + '），让其中任何一个上车，任务失败风险都会明显上升。'
        : '当前信息还不足以拉开差距，优先保证任务成功。') +
        (safe.length ? ' 相对可信：' + safe.join('、') + '。' : ''),
    };
  }

  function merlinVoteAdvice(game, res) {
    const seen = (game.mySeen || []).map(id => nameOf(game, id));
    if (!seen.length) {
      return { rec: '先在设置里填上「我看到的坏人」，这条建议才会精确',
        why: '梅林的最大优势是信息，把看到的人记进来，教练就能告诉你哪一队绝对不能上。' };
    }
    return {
      rec: '队伍里只要出现「' + seen.join('、') + '」中的任何一个，必须投反对',
      why: '这些人是你亲眼看到的坏人。但注意：反对的理由要说得"像推理"，不能像"我知道"。建议说「我觉得这队有问题，X 上轮的表现很怪」。',
      hidden: true,
    };
  }

  function percivalVoteAdvice(game, res) {
    const two = (game.mySeen || []).map(id => nameOf(game, id));
    if (two.length !== 2) {
      return { rec: '先在设置里填上「我看到的两个人」', why: '这样教练才能帮你判断谁更像真梅林，并提醒你别把他卖了。' };
    }
    return {
      rec: '队伍里同时出现「' + two.join('、') + '」中的两个时，重点看这轮会不会失败',
      why: '这两人一真一假。你要做的是"对两人一视同仁"——既不要特别保谁，也不要在投票上只针对其中一个。',
    };
  }

  function evilVoteAdvice(game, res) {
    const mates = (game.myTeam || []).map(id => nameOf(game, id));
    return {
      rec: mates.length
        ? '队伍里有「' + mates.join('、') + '」时，按局势决定赞成还是反对；没有队友时，尽量投赞成装好人'
        : '尽量投"看起来合理"的票：干净的队投赞成，脏队也跟着投反对',
      why: '坏人的票是最容易被抓的证据：你给"有自己人"的队伍投赞成会被模型记一笔。前期宁可跟着大家走。',
    };
  }

  /* ---- 发言建议 ---- */
  /* ---- 发言建议：结合别人刚说的话 ---- */
  function speechAdvice(roleKey, sit, res, game) {
    const pb = PLAYBOOK[roleKey];
    const say = [];
    const avoid = [];
    const me = game.selfId;
    const round = res.nextMission.index;
    const recent = (game.speeches || []).filter(s => (s.round || 1) >= round - 1);

    /* 1. 有人踩我 */
    const hitMe = recent.filter(s => s.kind === 'accuse' && (s.targets || []).indexOf(me) >= 0);
    if (hitMe.length) {
      const who = nameOf(game, hitMe[hitMe.length - 1].speaker);
      if (pb.side === 'evil') {
        say.push('回应 ' + who + '：「你觉得我哪轮有问题？说具体点，我改。」—— 别硬顶，顶得越凶越像。');
      } else if (roleKey === 'merlin') {
        say.push('回应 ' + who + '：「你可以怀疑我，但这轮上谁更重要。」—— 把话题带走，千万别急着自证。');
      } else {
        say.push('回应 ' + who + '：「你说我，那你说说我这票哪里不对？」—— 把举证责任推回去，顺便看谁跟着踩你。');
      }
    }

    /* 2. 有人保我 */
    const saveMe = recent.filter(s => s.kind === 'defend' && (s.targets || []).indexOf(me) >= 0);
    if (saveMe.length) {
      avoid.push('有人保你（' + saveMe.map(x => nameOf(game, x.speaker)).join('、') +
        '）时别立刻热络回应——你们会被绑成一对。点头带过就行。');
    }

    /* 3. 有人跳身份 */
    recent.filter(s => s.kind === 'claim' && s.claim).forEach(c => {
      const who = nameOf(game, c.speaker);
      if (c.claim === 'merlin') {
        if (roleKey === 'merlin') say.push(who + ' 跳梅林了。你是真梅林——别拆穿，先看他怎么带队；他可能在替你挡刀，也可能是坏人在钓。');
        else if (roleKey === 'percival') say.push(who + ' 跳梅林。他在你看到的两个人里吗？在 → 很可能在演；不在 → 可能是忠臣在替你挡。');
        else if (pb.side === 'evil') say.push(who + ' 跳梅林——正好，跟着质疑他，但别做第一个开火的。');
        else say.push(who + ' 跳梅林：可能是真的，也可能在钓。你先别表态，看他的下一票。');
      } else if (c.claim === 'percival') {
        say.push(who + ' 说自己是派西维尔——注意他保了谁，那大概率就是他眼里的"梅林"。');
      }
    });

    /* 4. 别人对"我最大的怀疑对象"做了什么 */
    const top = res.evilRank.filter(e => e.id !== me)[0];
    if (top) {
      const accusedTop = recent.filter(s => s.kind === 'accuse' && (s.targets || []).indexOf(top.id) >= 0);
      const defendedTop = recent.filter(s => s.kind === 'defend' && (s.targets || []).indexOf(top.id) >= 0);
      if (accusedTop.length) {
        say.push('已经有人在踩 ' + top.name + '（' + nameOf(game, accusedTop[0].speaker) +
          '）——你可以补一句顺势的，但别抢第一个，别让人看出"这是你的意思"。');
      }
      if (defendedTop.length) {
        say.push('记一笔：' + defendedTop.map(x => nameOf(game, x.speaker)).join('、') +
          ' 在保 ' + top.name + '（当前最可疑的人），他们可能是一伙的。');
      }
    }

    /* 5. 本轮还没人说话 */
    if (!recent.length) {
      say.push('这轮还没人开口，你可以先起个头：「我先说个感觉，X 上一轮的票有点急，但证据不足，我先记着。」——定调比给结论安全。');
    }

    /* 6. 局势基调 */
    if (sit.stance === 'must-win') {
      say.push('直接说：「这轮不能输，我建议上最稳的一队，X、Y 我不敢带。」');
    } else if (sit.stance === 'protect') {
      say.push('先表态：「我觉得这队可以过，先把这一分拿下」——别在优势轮浪费机会。');
    }

    /* 7. 角色红线 */
    if (roleKey === 'merlin') {
      avoid.push('不要说"这队肯定有问题"，换成"我觉得不太对，但说不上来"。');
      if (res.merlinRank.length && res.merlinRank[0].id === me) {
        avoid.push('模型认为你已经是"最像梅林"的人——这一轮最好故意错一次票，或少说两句。');
      }
    }
    if (roleKey === 'percival') avoid.push('不要对两个人中的任何一个说"我信你"。');
    if (roleKey === 'loyal') avoid.push('别把所有判断都说完——留一半给梅林说。');
    if (pb.side === 'evil') avoid.push('不要连续两轮投出"完美正确"的票，太干净反而显眼。');

    return { say, avoid };
  }

  /* ---- 风险 ---- */
  function riskOf(roleKey, res, game) {
    if (!res.merlinRank.length) return '';
    const top = res.merlinRank[0];
    const pb = PLAYBOOK[roleKey];
    if (roleKey === 'merlin') {
      if (top.id === game.selfId) {
        return '⚠️ 从投票模式看，你目前是全场"最像梅林"的人（' + pct(top.p) + '）。如果这局输了，刺客大概率会点你——这一轮开始收敛，允许自己错一次。';
      }
      return '当前最"像梅林"的是 ' + top.name + '（' + pct(top.p) + '）。他不是你的话，注意别在发言里替他背书，那会把他推出去。';
    }
    if (roleKey === 'percival') {
      const two = game.mySeen || [];
      if (top.id === game.selfId) {
        return '模型认为你自己的投票最"像梅林"（' + pct(top.p) + '）——说明你的掩护做得不错，刺客可能会点你而不是真梅林。继续保持对两人一视同仁。';
      }
      if (two.indexOf(top.id) >= 0) return '模型认为 ' + top.name + ' 最像梅林，而他在你看到的两个人里——他很可能就是真梅林，别把他卖了。';
      return '模型认为 ' + top.name + ' 最像梅林，但他不在你看到的两个人里。可能你看到的那位今天打得很保守。';
    }
    if (pb.side === 'evil') {
      return '当前 "最像梅林" 的是 ' + top.name + '（' + pct(top.p) + '），这就是最后该刺的人。但也可能是他装得好。';
    }
    if (top.id === game.selfId) {
      return '模型认为你自己的投票最"像梅林"（' + pct(top.p) + '）——你有点用力过猛了，下一轮故意错一票，别被刺客盯上。';
    }
    return '当前 "最像梅林" 的是 ' + top.name + '（' + pct(top.p) + '）。如果你是忠臣，可以在发言里替他分担一点火力。';
  }

  /* ==================== 主入口 ==================== */

  function build(game, res) {
    if (!res || !res.ok) return { ok: false };
    const roleKey = roleOf(game);
    const sit = situationOf(game, res);
    const reads = computeReads(game, res);
    const duos = computeDuos(game);
    const conflicts = computeConflicts(game);

    if (!roleKey) {
      // 没有身份（上帝视角 / 旁观）也给一条通用建议，不然投票页那一栏是空的
      const bestNoRole = res.suggestions && res.suggestions[0];
      return {
        ok: true, hasRole: false, situation: sit, reads, duos, conflicts,
        vote: goodVoteAdvice(game, res, sit),
        team: bestNoRole ? {
          ids: bestNoRole.team,
          why: '干净概率 ' + pct(bestNoRole.pClean) + '，预计失败卡 ' + bestNoRole.expFails.toFixed(2) + ' 张',
        } : null,
        tip: '在「设置 → 我拿到的角色」里选上你的身份，这里就会给出这一把的具体打法。',
      };
    }

    const pb = PLAYBOOK[roleKey];
    const isEvil = pb.side === 'evil';

    let vote;
    if (roleKey === 'merlin') vote = merlinVoteAdvice(game, res);
    else if (roleKey === 'percival') vote = percivalVoteAdvice(game, res);
    else if (isEvil) vote = evilVoteAdvice(game, res);
    else vote = goodVoteAdvice(game, res, sit);

    const best = res.suggestions && res.suggestions[0];
    const team = best ? {
      ids: best.team,
      why: '干净概率 ' + pct(best.pClean) + '，预计失败卡 ' + best.expFails.toFixed(2) + ' 张' +
        (best.team.indexOf(game.selfId) >= 0 ? '（含你）' : '（不含你）'),
    } : null;

    /* ---- 角色专属提示 ---- */
    const tips = [];
    if (roleKey === 'merlin' && (game.mySeen || []).length) {
      const cands = res.evilRank.filter(e => (game.mySeen || []).indexOf(e.id) < 0 && e.id !== game.selfId);
      if (cands.length) {
        tips.push((res.mordredInPlay
          ? '莫德雷德只可能在这几个人里：'
          : '你看不到的人：') + cands.slice(0, 5).map(e => e.name + '(' + pct(e.p) + ')').join('、') +
          (res.mordredInPlay ? '。模型目前更偏向 ' + cands[0].name + '，但证据很弱，别只靠这个。' : ''));
        tips.push('找莫德雷德的实战方法：盯住“任务结果和他投票完全不匹配”的人——比如他总投反对的队却一直成功，或者他力保的队老是出事。');
      }
    }
    if (roleKey === 'percival' && (game.mySeen || []).length === 2) {
      const two = game.mySeen.map(id => nameOf(game, id));
      tips.push('分辨真假梅林：真梅林反对的队伍往往真的出问题；莫甘娜容易用力过猛，明明没信息却非常笃定。');
      tips.push('你现在的两个候选是 ' + two.join(' 和 ') + '——这一轮如果他们同时上车，重点看这队会不会失败。');
    }
    if (roleKey === 'loyal') {
      const cand = res.merlinRank[0];
      if (cand) tips.push('你现在最像梅林的人是 ' + cand.name + '（' + pct(cand.p) + '）。忠臣的挡刀方式：替他把“反对某个队”的话先说出来，别点破他。');
    }

    // 梅林/派西维尔：如果推荐阵容里含已知坏人，要标红
    let teamDanger = '';
    if (roleKey === 'merlin' && (game.mySeen || []).length && team) {
      const hit = team.ids.filter(id => (game.mySeen || []).indexOf(id) >= 0);
      if (hit.length) teamDanger = '⚠️ 推荐阵容里含你已知的坏人：' + hit.map(id => nameOf(game, id)).join('、') + '，不要带。';
    }

    return {
      ok: true,
      hasRole: true,
      roleKey,
      role: pb,
      side: pb.side,
      situation: sit,
      vote,
      team,
      teamDanger,
      speech: speechAdvice(roleKey, sit, res, game),
      risk: riskOf(roleKey, res, game),
      tips,
      reads, duos, conflicts,
    };
  }

  /* ==================== 通用战术 ==================== */

  const GENERAL = [
    {
      title: '一条发言只说一件事',
      lines: [
        '好发言的结构：①我信谁 ②我踩谁 ③我这票为什么 ④下轮我想带谁 —— 一次别全说，留一半下轮用。',
        '说完一定要给一个"可验证的理由"（某张票、某次保人、某轮反常），没有理由的结论在老手眼里等于没信息。',
      ],
    },
    {
      title: '带队的三种打法',
      lines: [
        '稳队：上干净概率最高的几个人，目标是把任务过了。好人领先时优先用。',
        '试探队：故意带一个高度可疑的人，看他会不会失败、看谁会力保他。信息不足且输得起时用。',
        '反向队：专门带"大家都反对"的人，逼反对者暴露动机。风险最高，一般第 3 轮后才考虑。',
      ],
    },
    {
      title: '第一轮怎么开口',
      lines: [
        '保守型：「我先说个感觉，X 刚才那票有点急，但证据不足，我先记着。」',
        '进攻型：「我不太想带 X，他上一轮的票和他说的话对不上。」',
        '观察型：「我这轮没什么信息，先跟着最稳的一队走。」',
      ],
    },
    {
      title: '什么时候该认错',
      lines: [
        '你投错的票被指出来时，主动认：「这票我确实投错了。」死不认账比投错更可疑。',
        '但别连着认两次——连续认错的人会被当成"心里没底的好人"或者"在演的坏人"。',
      ],
    },
    {
      title: '读票的三条铁律',
      lines: [
        '① 谁给"有自己人"的队伍投赞成，谁就可疑。',
        '② 谁在关键轮次"消失"（不表态、不投票），谁就在躲。',
        '③ 两个人的票型长期高度一致 → 要么都在好人阵营互相认同，要么就是一伙的。反正要盯住。',
      ],
    },
    {
      title: '被冤枉了怎么办',
      lines: [
        '先问回去："你说我，具体是哪一票？"——让对方举证，别自己先解释一堆。',
        '别拉人下水（"那 X 不也投了吗"），这会让帮你的人也难做。',
        '如果确实说不清，就换战场："行，这轮先不带我，但下一轮我要带谁。"',
      ],
    },
  ];

  const ROLE_LIST = {
    good: ['merlin', 'percival', 'loyal', 'sorcererGood', 'lancelotBlue'],
    evil: ['morgana', 'assassin', 'mordred', 'oberon', 'minion', 'sorcererEvil', 'lancelotRed'],
  };

  return { PLAYBOOK, GENERAL, ROLE_LIST, build, computeDuos, computeConflicts };
});
