/*!
 * app.js — 阿瓦隆分析台 界面层
 * 无框架、无构建，纯 DOM 渲染 + localStorage 持久化。
 */
(function () {
  'use strict';

  var E = window.AvalonEngine;
  var KEY = 'avalon.analyst.v1';
  // 与 sw.js 的 VERSION 同步递增
  var APP_VERSION = 'V9';

  /* ================= 状态 ================= */

  var store = loadStore();
  var ui = {
    tab: 'board',
    toast: null,
    toastTimer: null,
    speech: { kind: 'accuse', speaker: null, targets: [], claim: '', text: '' },
    setup: { count: 7, names: [], selfId: null, myRole: null, mySeen: [], myTeam: [] },
    showPrompt: false,
    promptText: '',
  };

  function loadStore() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && Array.isArray(s.games)) {
          // 旧存档迁移：补齐缺失字段
          s.games = s.games.map(normalizeGame).filter(Boolean);
          if (s.activeId && !s.games.some(function (g) { return g.id === s.activeId; })) s.activeId = null;
          return s;
        }
      }
    } catch (e) { /* ignore */ }
    return { games: [], activeId: null };
  }

  // 把任意来源（旧存档 / 导入的 JSON）整理成引擎能吃的结构
  function normalizeGame(g) {
    if (!g || typeof g !== 'object' || !Array.isArray(g.players) || g.players.length < 5) return null;
    g.playerCount = g.players.length;
    g.players.forEach(function (p, i) {
      if (!p || typeof p !== 'object') p = g.players[i] = {};
      if (!p.id) p.id = 'p' + (i + 1);
      if (!p.name) p.name = '玩家' + (i + 1);
    });
    if (!g.roles) g.roles = E.buildRoles(g.playerCount, {});
    var roleSum = 0;
    Object.keys(g.roles).forEach(function (k) { roleSum += g.roles[k] || 0; });
    if (roleSum !== g.playerCount) g.roles = E.buildRoles(g.playerCount, {});
    if (g.sorcUses == null) g.sorcUses = 99;
    if (g.lancelotSwapRound === undefined) g.lancelotSwapRound = null;
    if (!Array.isArray(g.missions)) g.missions = [];
    if (!Array.isArray(g.speeches)) g.speeches = [];
    if (!g.revealed || typeof g.revealed !== 'object') g.revealed = {};
    if (!g.draft || typeof g.draft !== 'object') g.draft = { step: 'team', team: [], votes: {}, attempts: [] };
    if (!Array.isArray(g.mySeen)) g.mySeen = [];
    if (!Array.isArray(g.myTeam)) g.myTeam = [];
    if (!g.id) g.id = uid('g');
    if (!g.createdAt) g.createdAt = new Date().toISOString();
    return g;
  }

  function saveStore() {
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { toast('保存失败：浏览器存储已满'); }
  }

  function currentGame() {
    for (var i = 0; i < store.games.length; i++) {
      if (store.games[i].id === store.activeId) return store.games[i];
    }
    return null;
  }

  function uid(p) { return p + Math.random().toString(36).slice(2, 8); }

  /* ================= 工具 ================= */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pct(x) { return Math.round((x || 0) * 100) + '%'; }
  function nameOf(g, id) {
    for (var i = 0; i < g.players.length; i++) if (g.players[i].id === id) return g.players[i].name;
    return '?';
  }
  function names(g, ids) { return (ids || []).map(function (id) { return nameOf(g, id); }).join('、'); }
  function clamp01(x) { return Math.max(0, Math.min(1, x || 0)); }
  // 玩家名字 + 「我」标记，方便现场快速定位自己
  function chipName(g, p) {
    return esc(p.name) + (g.selfId === p.id ? '<i class="me-mark">我</i>' : '');
  }

  function scoreOf(g) {
    var good = 0, evil = 0;
    (g.missions || []).forEach(function (m) {
      if (m.outcome === 'success') good++;
      else if (m.outcome === 'fail' || m.outcome === 'rejected') evil++;
    });
    return { good: good, evil: evil };
  }

  // 分析开销不大但也不小，做一层缓存：数据没变就不重算
  var _cacheKey = null, _cacheRes = null;
  function analyzeCached(g) {
    var key;
    try {
      key = JSON.stringify([g.selfId, g.roles, g.lancelotSwapRound, g.sorcUses,
        g.myRole, g.mySeen, g.myTeam, g.missions, g.speeches, g.players]);
    } catch (e) { key = String(Date.now()); }
    if (key === _cacheKey && _cacheRes) return _cacheRes;
    _cacheKey = key;
    _cacheRes = E.analyze(g, { selfKnownGood: !!g.selfId });
    return _cacheRes;
  }

  function toast(msg) {
    ui.toast = msg;
    var el = document.getElementById('toast');
    if (el) { el.textContent = msg; el.classList.add('show'); }
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(function () {
      var e2 = document.getElementById('toast');
      if (e2) e2.classList.remove('show');
      ui.toast = null;
    }, 2200);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast('已复制到剪贴板'); },
        function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('已复制到剪贴板'); }
    catch (e) { toast('复制失败，请手动选择文本'); }
    document.body.removeChild(ta);
  }

  /* ================= 顶部 ================= */

  function renderHeader(g) {
    var sc = scoreOf(g);
    var good = sc.good, evil = sc.evil;
    var nextIdx = (g.missions || []).length + 1;
    var size = E.missionSize(g.playerCount, nextIdx);
    var fails = E.failsRequired(g.playerCount, nextIdx);
    var overText = '';
    if (good >= 3) overText = '好人已获胜';
    if (evil >= 3) overText = '坏人已获胜';

    return '' +
      '<header class="hdr">' +
        '<div class="hdr-row">' +
          '<div class="brand"><span class="brand-dot"></span>阿瓦隆 · 分析台</div>' +
          '<div class="score">' +
            '<span class="pill good">好 ' + good + '</span>' +
            '<span class="pill evil">坏 ' + evil + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="hdr-sub">' +
          '第 ' + nextIdx + ' 轮 · 需 ' + size + ' 人上车 · ' +
          (fails > 1 ? '失败 2 张判负' : '失败 1 张判负') +
          (overText ? ' · <b class="done">' + overText + '</b>' : '') +
        '</div>' +
      '</header>';
  }

  /* ================= 底部导航 ================= */

  function renderTabbar() {
    var tabs = [
      { k: 'board', icon: '🎯', label: '对局' },
      { k: 'talk', icon: '🎤', label: '发言' },
      { k: 'analysis', icon: '📊', label: '分析' },
      { k: 'guide', icon: '📖', label: '攻略' },
      { k: 'setting', icon: '⚙️', label: '设置' },
    ];
    return '<nav class="tabbar">' + tabs.map(function (t) {
      return '<button class="tab' + (ui.tab === t.k ? ' active' : '') + '" data-act="tab" data-tab="' + t.k + '">' +
        '<span class="tab-icon">' + t.icon + '</span><span class="tab-label">' + t.label + '</span></button>';
    }).join('') + '</nav>';
  }

  /* ================= 开局页 ================= */

  function rolesOf(opts) { return E.buildRoles(ui.setup.count, opts); }
  function sorcOn(g) { return !!(g.roles && (g.roles.sorcererGood > 0 || g.roles.sorcererEvil > 0)); }
  function swapOn(g) { return !!(g.roles && g.roles.lancelotRed > 0 && g.roles.lancelotBlue > 0); }

  function roleOptsOf(g) {
    var r = g.roles || {};
    return {
      sorcGood: (r.sorcererGood || 0) > 0,
      sorcEvil: (r.sorcererEvil || 0) > 0,
      lancelot: !!(r.lancelotRed > 0 && r.lancelotBlue > 0),
    };
  }

  function roleToggleHtml(opts, prefix) {
    function chip(on, label, act) {
      return '<button class="chip' + (on ? ' on' : '') + '" data-act="' + act + '">' + label + '</button>';
    }
    var roles = E.buildRoles(ui.setup.count, opts);
    var sc = E.sideCounts(roles);
    var total = sc.good + sc.evil;
    var bad = total !== ui.setup.count;
    return '<div class="chips small">' +
      chip(opts.sorcGood, '好术士', prefix + '-sorcg') +
      chip(opts.sorcEvil, '坏术士', prefix + '-sorce') +
      chip(opts.lancelot, '红蓝兰斯洛特', prefix + '-lancelot') +
      '</div>' +
      '<div class="meta-line" style="text-align:left;margin-top:8px">' +
      E.roleSummary(roles) +
      '<br><b class="' + (bad ? 'text-evil' : 'text-good') + '">好人 ' + sc.good + ' · 坏人 ' + sc.evil + '</b>' +
      (bad ? '（需要 ' + ui.setup.count + ' 人，请调整）' : '') +
      (opts.sorcGood || opts.sorcEvil
        ? '<br><span class="muted">术士反转：不限次数（设置页可改成每局 1 次）</span>'
        : '') +
      '</div>';
  }

  /* ---- 角色与视野 ---- */
  function roleOptionsHtml(current) {
    var opts = '<option value="">我拿到的角色…</option>';
    opts += '<optgroup label="好人">';
    ['merlin', 'percival', 'loyal', 'sorcererGood'].forEach(function (k) {
      opts += '<option value="' + k + '"' + (current === k ? ' selected' : '') + '>' + E.ROLES[k].label + '</option>';
    });
    opts += '</optgroup><optgroup label="坏人">';
    ['morgana', 'assassin', 'mordred', 'oberon', 'minion', 'sorcererEvil'].forEach(function (k) {
      opts += '<option value="' + k + '"' + (current === k ? ' selected' : '') + '>' + E.ROLES[k].label + '</option>';
    });
    opts += '</optgroup><optgroup label="兰斯洛特">';
    ['lancelotBlue', 'lancelotRed'].forEach(function (k) {
      opts += '<option value="' + k + '"' + (current === k ? ' selected' : '') + '>' + E.ROLES[k].label + '</option>';
    });
    opts += '</optgroup>';
    return opts;
  }

  function visionEditorHtml(role, seen, team, prefix, players, selfId) {
    if (!role || !E.ROLES[role]) return '';
    var isEvil = E.ROLES[role].side === 'evil';
    var needTwo = (role === 'percival');
    var needTeam = isEvil && role !== 'oberon';
    if (!isEvil && role !== 'merlin' && !needTwo) return '';

    var arr = needTeam ? team : seen;
    var act = needTeam ? (prefix + '-team') : (prefix + '-seen');
    var label = needTwo ? '你看到的两个人（选 2 个）'
      : (needTeam ? '你认识的队友（奥伯伦除外）' : '你看到的坏人（可多选）');

    var chips = players.filter(function (p) { return p.id !== selfId; }).map(function (p) {
      var on = arr.indexOf(p.id) >= 0;
      return '<button class="chip' + (on ? ' on' : '') + '" data-act="' + act + '" data-id="' + p.id + '">' + esc(p.name) + '</button>';
    }).join('');

    return '<h2 class="h2 mt">' + label + '</h2><div class="chips small">' + chips + '</div>' +
      '<p class="hint">' + (needTwo ? '正好选 2 个。' : '记不清可以先留空，之后在设置里补。') +
      ' 这一栏会当成硬信息用，能明显提升准确度。</p>';
  }

  function renderSetup() {
    var s = ui.setup;
    if (!s.roleOpts) s.roleOpts = { sorcGood: false, sorcEvil: false, lancelot: false };

    var seats = '';
    var listForVision = [];
    for (var i = 0; i < s.count; i++) {
      seats += '<div class="seat">' +
        '<span class="seat-no">' + (i + 1) + '</span>' +
        '<input class="seat-input" data-act="setup-name" data-i="' + i + '" value="' + esc(s.names[i] || '') + '" placeholder="玩家' + (i + 1) + '" maxlength="8" />' +
        '</div>';
      listForVision.push({ id: 'p' + (i + 1), name: s.names[i] || ('玩家' + (i + 1)) });
    }

    var selfOpts = '<option value="">不指定（旁观/上帝视角）</option>';
    for (var j = 0; j < s.count; j++) {
      var v = 'p' + (j + 1);
      selfOpts += '<option value="' + v + '"' + (s.selfId === v ? ' selected' : '') + '>' + esc(s.names[j] || ('玩家' + (j + 1))) + '</option>';
    }

    var history = '';
    if (store.games.length) {
      history = '<section class="card"><h2 class="h2">历史对局</h2><div class="list">' +
        store.games.map(function (g) {
          var done = (g.missions || []).length;
          var sc = scoreOf(g);
          var scoreTxt = sc.good >= 3 ? '好人胜' : (sc.evil >= 3 ? '坏人胜' : sc.good + ' : ' + sc.evil);
          return '<div class="list-row">' +
            '<button class="list-item" data-act="open-game" data-id="' + g.id + '">' +
              '<span>' + esc(g.name || ('对局 ' + new Date(g.createdAt).toLocaleDateString())) + '</span>' +
              '<span class="muted">' + g.playerCount + ' 人 · ' + done + ' 轮 · ' + scoreTxt + '</span>' +
            '</button>' +
            '<button class="list-del" data-act="del-game" data-id="' + g.id + '">✕</button>' +
          '</div>';
        }).join('') + '</div></section>';
    }

    return '<div class="setup">' +
      '<div class="hero">' +
        '<div class="hero-badge">AVALON</div>' +
        '<h1>阿瓦隆 · 分析台</h1>' +
        '<p>记录票型与发言，自动推算谁在说谎</p>' +
      '</div>' +
      '<section class="card">' +
        '<h2 class="h2">人数</h2>' +
        '<div class="stepper">' +
          '<button class="step-btn" data-act="count-" ' + (s.count <= 5 ? 'disabled' : '') + '>−</button>' +
          '<div class="step-val">' + s.count + ' <small>人</small></div>' +
          '<button class="step-btn" data-act="count+" ' + (s.count >= 10 ? 'disabled' : '') + '>＋</button>' +
        '</div>' +
        '<div class="meta-line">坏人 ' + E.sideCounts(rolesOf(s.roleOpts)).evil + ' 名 · 官方推荐配置可调</div>' +
        '<h2 class="h2 mt">扩展角色</h2>' +
        roleToggleHtml(s.roleOpts, 'setup') +
        '<h2 class="h2 mt">玩家昵称</h2>' +
        '<div class="seats">' + seats + '</div>' +
        '<h2 class="h2 mt">我是谁</h2>' +
        '<select class="select" data-act="setup-self">' + selfOpts + '</select>' +
        '<h2 class="h2 mt">我拿到的角色</h2>' +
        '<select class="select" data-act="setup-role">' + roleOptionsHtml(s.myRole) + '</select>' +
        (s.myRole && !s.selfId ? '<p class="warn">先在上面选一下你坐哪个位置，角色约束才能生效。</p>' : '') +
        visionEditorHtml(s.myRole, s.mySeen, s.myTeam, 'setup', listForVision, s.selfId) +
        '<p class="hint">指定自己后，引擎会把「你一定是好人」当作铁律，准确度会更高。若你是上帝视角，可以不指定。</p>' +
        '<button class="btn primary lg" data-act="start">开始记录</button>' +
      '</section>' +
      history +
      '<div class="foot">数据只保存在这台手机上 · 建议用「添加到主屏幕」使用</div>' +
      '</div>';
  }

  /* ================= 对局页 ================= */

  function renderBoard(g) {
    var d = g.draft || (g.draft = { step: 'team', team: [], votes: {}, attempts: [] });
    var idx = (g.missions || []).length + 1;
    var size = E.missionSize(g.playerCount, idx);
    var fails = E.failsRequired(g.playerCount, idx);

    var html = '';
    var sc = scoreOf(g);
    if (sc.good >= 3 || sc.evil >= 3) {
      var win = sc.good >= 3;
      return '<section class="card center"><div class="big">' +
        (win ? '好人获胜 🎉' : '坏人获胜') + '</div>' +
        '<p class="muted">比分 好人 ' + sc.good + ' : ' + sc.evil + ' 坏人<br>' +
        '想要引擎的准确率，到设置页填真实身份，再去分析页看「复盘对照」。</p>' +
        '<button class="btn" data-act="tab" data-tab="analysis">看分析</button>' +
        '</section>' + renderHistory(g);
    }

    if (g.missions.length >= 10) {
      html += '<section class="card center"><div class="big">对局已打满</div><p class="muted">可以到「设置」里开新的一局，或导出本局数据。</p></section>';
      return html + renderHistory(g);
    }

    if (d.step === 'team') {
      var attempts = (d.attempts || []).length;
      var pickHint = '';
      try {
        var resT = analyzeCached(g);
        var CT = window.AvalonCoach;
        if (resT && resT.ok && CT) {
          var ct = CT.build(g, resT);
          // 只有推荐阵容刚好符合人数、且不与已知坏人冲突时才提供一键选队
          if (ct && ct.ok && ct.team && ct.team.ids.length === size && !ct.teamDanger) {
            pickHint = '<div class="vote-hint"><div class="vh-t">教练推荐</div>' +
              '<div class="vh-rec">' + ct.team.ids.map(function (id) {
                return '<span class="mini-chip">' + esc(nameOf(g, id)) + '</span>';
              }).join('') + '</div>' +
              '<div class="vh-why">' + esc(ct.team.why) + '</div></div>' +
              '<button class="btn ghost" data-act="apply-team">按建议一键选队</button>';
          }
        }
      } catch (e) { /* 推荐只是辅助 */ }
      html += '<section class="card">' +
        '<div class="row-between"><h2 class="h2">第 ' + idx + ' 轮 · 组队</h2>' +
        '<span class="tag">需要 ' + size + ' 人' + (fails > 1 ? ' · 双失败' : '') + '</span></div>' +
        (attempts ? '<p class="warn">已有 ' + attempts + ' 次提案被否决' + (attempts >= 4 ? '，再否决一次本轮直接判负！' : '') + '</p>' : '') +
        '<div class="chips">' + g.players.map(function (p) {
          var on = d.team.indexOf(p.id) >= 0;
          return '<button class="chip' + (on ? ' on' : '') + '" data-act="toggle-team" data-id="' + p.id + '">' + chipName(g, p) + '</button>';
        }).join('') + '</div>' +
        '<div class="hint">已选 <b>' + d.team.length + '</b> / ' + size + ' 人</div>' +
        pickHint +
        '<button class="btn primary" data-act="to-votes" ' + (d.team.length !== size ? 'disabled' : '') + '>下一步：记录投票</button>' +
        '</section>';
    } else if (d.step === 'votes') {
      var voteHint = '';
      try {
        var resV = analyzeCached(g);
        var CV = window.AvalonCoach;
        if (resV && resV.ok && CV) {
          var cv = CV.build(g, resV);
          if (cv && cv.ok && cv.vote) {
            voteHint = '<div class="vote-hint"><div class="vh-t">教练建议</div>' +
              '<div class="vh-rec">' + esc(cv.vote.rec) + '</div>' +
              '<div class="vh-why">' + esc(cv.vote.why) + '</div></div>';
          }
        }
      } catch (e) { /* 建议只是辅助，出错不影响记录 */ }
      html += '<section class="card">' +
        '<div class="row-between"><h2 class="h2">投票</h2><span class="tag">' + esc(names(g, d.team)) + '</span></div>' +
        voteHint +
        '<p class="hint">记不清就留「未投」，不影响其他票的推算。</p>' +
        '<div class="votes">' + g.players.map(function (p) {
          var v = d.votes[p.id] || '';
          var cls = d.team.indexOf(p.id) >= 0 ? ' in-team' : '';
          return '<div class="vote-row' + cls + '">' +
            '<span class="vote-name">' + chipName(g, p) + '</span>' +
            '<div class="seg">' +
              '<button class="seg-btn' + (v === 'yes' ? ' on yes' : '') + '" data-act="vote" data-id="' + p.id + '" data-v="yes">赞成</button>' +
              '<button class="seg-btn' + (v === 'no' ? ' on no' : '') + '" data-act="vote" data-id="' + p.id + '" data-v="no">反对</button>' +
              '<button class="seg-btn' + (v === '' ? ' on unk' : '') + '" data-act="vote" data-id="' + p.id + '" data-v="">未投</button>' +
            '</div>' +
            '</div>';
        }).join('') + '</div>' +
        '<button class="btn primary" data-act="submit-votes">提交投票</button>' +
        '<button class="btn ghost" data-act="back-team">返回改队伍</button>' +
        '</section>';
    } else if (d.step === 'result') {
      var failBtns = '';
      for (var f = 1; f <= d.team.length; f++) {
        failBtns += '<button class="btn evil" data-act="result" data-outcome="fail" data-fail="' + f + '">失败 ' + f + ' 张</button>';
      }
      html += '<section class="card">' +
        '<h2 class="h2">任务结果</h2>' +
        '<p class="hint">队伍：' + esc(names(g, d.team)) + '</p>' +
        (sorcOn(g) ? '<p class="warn">本局有术士：如果能不看牌面，就选「张数未知」——引擎会自动把“结果可能被反转”算进去，推断会准很多。</p>' : '') +
        '<div class="result-grid">' +
          '<button class="btn ok" data-act="result" data-outcome="success">✅ 任务成功</button>' +
          failBtns +
          '<button class="btn evil" data-act="result" data-outcome="fail" data-fail="unknown">失败（张数未知）</button>' +
          '<button class="btn ghost" data-act="result" data-outcome="rejected">❌ 提案被否决</button>' +
        '</div>' +
        '</section>';
    }

    return html + renderHistory(g);
  }

  function renderHistory(g) {
    if (!g.missions.length) {
      return '<section class="card empty"><p>还没有记录。<br>从上方开始第一轮吧。</p></section>';
    }
    var rows = g.missions.slice().reverse().map(function (m) {
      var ok = m.outcome === 'success';
      var bad = m.outcome === 'fail';
      var rej = m.outcome === 'rejected';
      var cls = ok ? 'ok' : (bad ? 'bad' : 'rej');
      var label = ok ? '成功' : (bad ? (m.failCount === null || m.failCount === undefined ? '失败·张数未知' : '失败 ' + (m.failCount || 1) + ' 张') : '流局');
      var atts = (m.attempts || []).map(function (a, i) {
        var v = a.votes || {};
        var voteTxt = g.players.map(function (p) {
          var x = v[p.id];
          if (x === 'yes') return '<span class="v-yes">' + esc(p.name) + '</span>';
          if (x === 'no') return '<span class="v-no">' + esc(p.name) + '</span>';
          return '';
        }).filter(Boolean).join(' ');
        return '<div class="att">' +
          '<span class="att-no">#' + (i + 1) + '</span>' +
          '<span class="att-team">' + esc(a.team.map(function (id) { return nameOf(g, id); }).join('、')) + '</span>' +
          '<span class="att-tag ' + (a.approved ? 'pass' : 'deny') + '">' + (a.approved ? '通过' : '否决') + '</span>' +
          (voteTxt ? '<div class="att-votes">' + voteTxt + '</div>' : '') +
          '</div>';
      }).join('');
      if (m.index === g.missions.length) {
        atts += '<div class="att-actions"><button class="link-btn" data-act="undo-mission" data-idx="' + m.index + '">录错了？撤销这一轮</button></div>';
      }
      return '<details class="mission ' + cls + '">' +
        '<summary><span class="m-no">' + m.index + '</span><span class="m-res">' + label + '</span>' +
        '<span class="m-team">' + esc(E.missionSize(g.playerCount, m.index) + ' 人') + '</span></summary>' +
        '<div class="atts">' + atts + '</div>' +
        '</details>';
    }).join('');
    return '<section class="card"><h2 class="h2">任务记录</h2><div class="missions">' + rows + '</div></section>';
  }

  /* ================= 发言页 ================= */

  function renderTalk(g) {
    var s = ui.speech;
    if (!s.speaker || !g.players.some(function (p) { return p.id === s.speaker; })) {
      s.speaker = g.players[0].id;
    }

    var kindBtns = [
      { k: 'accuse', label: '踩 (指认)' },
      { k: 'defend', label: '保 (维护)' },
      { k: 'claim', label: '声明身份' },
      { k: 'info', label: '补充信息' },
    ].map(function (k) {
      return '<button class="chip' + (s.kind === k.k ? ' on' : '') + '" data-act="sp-kind" data-k="' + k.k + '">' + k.label + '</button>';
    }).join('');

    var claimSelect = '';
    if (s.kind === 'claim') {
      var opts = [['', '选择身份…'], ['merlin', '我是梅林'], ['percival', '我是派西维尔'],
        ['loyal', '我是忠臣/好人'], ['evil', '我是坏人（自曝/诈）'], ['percival_view', '我是派西维尔（报视野）']];
      claimSelect = '<div class="field"><label>声明</label><select class="select" data-act="sp-claim">' +
        opts.map(function (o) {
          return '<option value="' + o[0] + '"' + (s.claim === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></div>';
    }

    var targetLabel = s.kind === 'claim'
      ? (s.claim === 'percival_view' ? '看到的两个人（选 2 个）' : '补充指认（可选）')
      : (s.kind === 'defend' ? '保谁' : (s.kind === 'accuse' ? '踩谁' : '涉及谁（可选）'));

    var targets = '<div class="field"><label>' + targetLabel + '</label><div class="chips small">' +
      g.players.filter(function (p) { return p.id !== s.speaker || s.kind === 'info'; }).map(function (p) {
        var on = s.targets.indexOf(p.id) >= 0;
        return '<button class="chip' + (on ? ' on' : '') + '" data-act="sp-target" data-id="' + p.id + '">' + chipName(g, p) + '</button>';
      }).join('') + '</div></div>';

    // 发言按轮次分组展示，一局打久了也好翻；最新的在最上面
    var timeline = '';
    var lastRound = null;
    g.speeches.slice().reverse().forEach(function (x) {
      var r = x.round || '?';
      if (r !== lastRound) {
        timeline += '<li class="sp-round-head">第 ' + r + ' 轮</li>';
        lastRound = r;
      }
      var kindLabel = { accuse: '踩', defend: '保', claim: '声明', info: '信息' }[x.kind] || x.kind;
      var extra = '';
      if (x.kind === 'claim' && x.claim) {
        var rl = E.ROLES[x.claim] ? E.ROLES[x.claim].label : x.claim;
        if (x.claim === 'percival_view') rl = '派西维尔视野';
        extra = '（' + rl + (x.targets.length ? '：' + names(g, x.targets) : '') + '）';
      } else if (x.targets && x.targets.length) {
        extra = ' → ' + names(g, x.targets);
      }
      timeline += '<li class="sp-item">' +
        '<span class="sp-who">' + esc(nameOf(g, x.speaker)) + '</span>' +
        '<span class="sp-kind ' + x.kind + '">' + kindLabel + '</span>' +
        '<span class="sp-body">' + esc(extra || (x.text ? '' : '—')) + (x.text ? '<span class="sp-text">' + esc(x.text) + '</span>' : '') + '</span>' +
        '<button class="sp-del" data-act="sp-del" data-id="' + x.id + '">✕</button>' +
        '</li>';
    });

    return '<section class="card">' +
        '<h2 class="h2">快速记录</h2>' +
        '<p class="hint">记「谁踩谁 / 谁保谁」会直接参与推断：被多人踩的人嫌疑上升，被保的人下降。</p>' +
        '<div class="field"><label>谁在说</label><div class="chips small">' +
          g.players.map(function (p) {
            return '<button class="chip' + (s.speaker === p.id ? ' on' : '') + '" data-act="sp-speaker" data-id="' + p.id + '">' + chipName(g, p) + '</button>';
          }).join('') +
        '</div></div>' +
        '<div class="field"><label>类型</label><div class="chips small">' + kindBtns + '</div></div>' +
        claimSelect +
        targets +
        '<div class="field"><label>原话 / 备注（可选）</label>' +
          '<textarea class="ta" data-act="sp-text" rows="2" placeholder="例如：他说「我觉得 3 号刚才那票有问题」">' + esc(ui.speech.text) + '</textarea></div>' +
        '<div class="btn-row">' +
          '<button class="btn primary" data-act="sp-save">记下</button>' +
          '<button class="btn" data-act="sp-save-next">记下并换下一位</button>' +
        '</div>' +
      '</section>' +
      '<section class="card"><h2 class="h2">发言时间线</h2>' +
        (g.speeches.length ? '<ul class="sp-list">' + timeline + '</ul>' : '<p class="empty-p">还没有发言记录。</p>') +
      '</section>';
  }

  /* ================= 分析页 ================= */

  function renderCoach(g, res) {
    var C = window.AvalonCoach;
    if (!C) return '';
    var c = C.build(g, res);
    if (!c.ok) return '';

    if (!c.hasRole) {
      return '<section class="card coach-card"><h2 class="h2">教练</h2>' +
        '<p class="hint">' + esc(c.tip) + '</p></section>';
    }

    var pb = c.role, sit = c.situation;
    var html = '<section class="card coach-card">' +
      '<div class="coach-head"><span class="coach-role ' + (pb.side === 'evil' ? 'evil' : 'good') + '">' + esc(pb.label) + '</span>' +
        '<span class="coach-side">' + (pb.side === 'evil' ? '坏人阵营' : '好人阵营') + '</span></div>' +
      '<div class="coach-line"><b>目标</b>' + esc(pb.goal) + '</div>' +
      '<div class="coach-line"><b>你知道</b>' + esc(pb.info) + '</div>' +
      '<div class="coach-core">' + esc(pb.core) + '</div>' +
      '<div class="coach-sec">这一轮 · 第 ' + sit.round + ' 轮，需 ' + sit.size + ' 人，失败 ' + sit.needFails + ' 张判负</div>' +
      '<div class="coach-line">' + esc(sit.headline) + '</div>' +
      '<div class="coach-vote"><b>投票</b><div>' + esc(c.vote.rec) + '</div>' +
        '<div class="coach-why">' + esc(c.vote.why) + '</div></div>' +
      (c.team ? '<div class="coach-vote"><b>推荐上车</b><div>' +
        c.team.ids.map(function (id) { return '<span class="mini-chip">' + esc(nameOf(g, id)) + '</span>'; }).join('') +
        '</div><div class="coach-why">' + esc(c.team.why) + '</div></div>' : '') +
      (c.teamDanger ? '<p class="warn">' + esc(c.teamDanger) + '</p>' : '') +
      '<div class="coach-talk"><div class="talk-title">这样说</div>' +
        c.speech.say.map(function (s) { return '<div class="talk-line">· ' + esc(s) + '</div>'; }).join('') +
        (c.speech.avoid.length ? '<div class="talk-title avoid">别说</div>' +
          c.speech.avoid.map(function (s) { return '<div class="talk-line">· ' + esc(s) + '</div>'; }).join('') : '') +
      '</div>' +
      (c.risk ? '<div class="coach-risk">' + esc(c.risk) + '</div>' : '') +
      ((c.tips && c.tips.length) ? '<div class="coach-tips">' +
        c.tips.map(function (t) { return '<div class="talk-line">· ' + esc(t) + '</div>'; }).join('') + '</div>' : '') +
      '<p class="hint" style="margin-top:10px">完整打法、该做/不该做/话术，看底部「攻略」页 →</p>' +
      '</section>';

    if (c.reads && c.reads.length) {
      html += '<section class="card"><h2 class="h2">读牌</h2>' +
        c.reads.map(function (r) {
          return '<div class="read-row"><span class="read-name">' + esc(r.name) + '</span>' +
            '<span class="read-p">' + pct(r.p) + '</span>' +
            '<span class="read-tags">' + r.tags.map(function (t) { return '<span class="tag-mini">' + esc(t) + '</span>'; }).join('') + '</span></div>';
        }).join('') + '</section>';
    }

    if ((c.duos && c.duos.length) || (c.conflicts && c.conflicts.length)) {
      html += '<section class="card"><h2 class="h2">抱团与矛盾</h2>';
      if (c.duos && c.duos.length) {
        html += c.duos.map(function (d) {
          return '<div class="duo-row">· ' + esc(nameOf(g, d.a)) + ' 和 ' + esc(nameOf(g, d.b)) +
            ' 票型一致率 ' + pct(d.rate) + '（共 ' + d.shared + ' 票）</div>';
        }).join('');
      }
      if (c.conflicts && c.conflicts.length) {
        html += c.conflicts.slice(0, 4).map(function (x) {
          return '<div class="conflict-row">! ' + esc(x.text) + '</div>';
        }).join('');
      }
      html += '<p class="hint">票型一致率高 = 可能在抱团；说了坏又投赞成 = 言行不一致，两者都可疑。</p></section>';
    }

    return html;
  }

  function renderAnalysis(g) {
    var res = analyzeCached(g);
    if (!res.ok) {
      return '<section class="card empty"><p>' + esc(res.reason) + '</p></section>';
    }

    var html = '';

    // 教练（最重要，放最上面）
    html += renderCoach(g, res);

    // 概览
    var confLabel = { low: '低', mid: '中', high: '高' }[res.confidence] || '低';
    html += '<section class="card hero-card">' +
      '<div class="hero-row">' +
        '<div><div class="k">下一轮</div><div class="v">第 ' + res.nextMission.index + ' 轮</div></div>' +
        '<div><div class="k">上车人数</div><div class="v">' + res.nextMission.size + '</div></div>' +
        '<div><div class="k">失败卡</div><div class="v">' + res.nextMission.failsRequired + ' 张</div></div>' +
      '</div>' +
      '<div class="stat-line">已分析：' + res.sampleCounts.missions + ' 轮任务 · ' + res.sampleCounts.votes + ' 张票 · ' + res.sampleCounts.speeches + ' 条发言' +
        ' · 可信度 <b class="conf ' + res.confidence + '">' + confLabel + '</b></div>' +
      (res.advice ? '<p class="advice">' + esc(res.advice) + '</p>' : '') +
      '</section>';

    // 可疑度
    var anyBand = !!(res.band && res.evilRank.some(function (e) {
      var b = res.band[e.id];
      return b && (b[1] - b[0]) > 0.06;
    }));
    html += '<section class="card"><h2 class="h2">可疑度排名</h2><div class="rank">' +
      res.evilRank.map(function (e, i) {
        var p = clamp01(e.p);
        var cls = p > 0.66 ? 'hot' : (p > 0.33 ? 'warm' : 'cool');
        var self = (e.id === g.selfId) ? ' <span class="mini">你</span>' : '';
        var b = res.band && res.band[e.id];
        var bandTxt = (b && (b[1] - b[0]) > 0.06) ? '<div class="band">' + pct(b[0]) + ' ~ ' + pct(b[1]) + '</div>' : '';
        return '<div class="rank-item"><div class="rank-row">' +
          '<span class="rank-no">' + (i + 1) + '</span>' +
          '<span class="rank-name">' + esc(e.name) + self + '</span>' +
          '<div class="bar"><i class="' + cls + '" style="width:' + Math.max(2, p * 100) + '%"></i></div>' +
          '<span class="rank-p">' + pct(p) + '</span>' +
          '</div>' + bandTxt + '</div>';
      }).join('') + '</div>' +
      (anyBand ? '<p class="hint">有几行下面标了区间：那是"术士完全不用 / 完全必用反转"两种极端下结论的浮动范围，越窄越可信。</p>' : '') +
      '</section>';

    // 关键证据
    html += renderEvidence(g, res);

    // 角色推断
    html += renderRoleGuess(g, res);

    // 最可能组合
    if (res.topWorlds.length && res.topWorlds[0].p > 0.12) {
      html += '<section class="card"><h2 class="h2">最可能的坏人组合</h2><div class="worlds">' +
        res.topWorlds.slice(0, 3).map(function (w, i) {
          return '<div class="world"><span class="world-i">' + '①②③'[i] + '</span>' +
            '<span class="world-names">' + esc(w.names.join(' + ')) + '</span>' +
            '<span class="world-p">' + pct(w.p) + '</span></div>';
        }).join('') + '</div></section>';
    }

    // 推荐阵容
    html += '<section class="card"><h2 class="h2">推荐上车</h2><div class="sugs">' +
      res.suggestions.map(function (s) {
        return '<div class="sug">' +
          '<div class="sug-head"><span class="tag ' + (s.tag === '稳健' ? 'gold' : (s.tag === '试探' ? 'red' : '')) + '">' + s.tag + '</span>' +
          '<span class="sug-p">干净概率 ' + pct(s.pClean) + '</span></div>' +
          '<div class="sug-team">' + s.team.map(function (id) { return '<span class="mini-chip">' + esc(nameOf(g, id)) + '</span>'; }).join('') + '</div>' +
          '<div class="sug-meta">预计失败卡 ' + s.expFails.toFixed(2) + ' 张' +
          (s.testTarget ? ' · 用来看清 ' + esc(nameOf(g, s.testTarget)) : '') + '</div>' +
          '</div>';
      }).join('') + '</div></section>';

    // 梅林暴露
    if (res.merlinRank.length && res.merlinRank[0].p > 0.25) {
      html += '<section class="card"><h2 class="h2">梅林暴露风险</h2>' +
        '<p class="hint">谁的投票最像「知道答案的人」。坏人看了这段就知道该刺谁；好人看了要知道该藏谁。</p>' +
        '<div class="rank">' + res.merlinRank.slice(0, 3).map(function (m) {
          return '<div class="rank-row">' +
            '<span class="rank-name">' + esc(m.name) + '</span>' +
            '<div class="bar"><i class="' + (m.p > 0.45 ? 'hot' : 'warm') + '" style="width:' + Math.max(2, m.p * 100) + '%"></i></div>' +
            '<span class="rank-p">' + pct(m.p) + '</span>' +
            '</div>';
        }).join('') + '</div></section>';
    }

    // 票型
    var hasVotes = res.voteStats.some(function (v) { return v.total > 0; });
    if (hasVotes) {
      html += '<section class="card"><h2 class="h2">票型速览</h2><div class="vote-stats">' +
        res.voteStats.filter(function (v) { return v.total > 0; }).map(function (v) {
          return '<div class="vs-row"><span class="vs-name">' + esc(v.name) + '</span>' +
            '<span class="vs-num"><b class="v-yes">' + v.yes + '</b> / <b class="v-no">' + v.no + '</b></span>' +
            '<div class="bar"><i class="' + (v.rate < 0.35 ? 'hot' : (v.rate > 0.8 ? 'cool' : 'warm')) + '" style="width:' + Math.round(v.rate * 100) + '%"></i></div>' +
            '</div>';
        }).join('') + '</div></section>';
    }

    // 发言线索
    var accLines = [];
    Object.keys(res.speech.accuseOut).forEach(function (id) {
      var a = res.speech.accuseOut[id];
      if (a && a.length) accLines.push('<div class="line"><b>' + esc(nameOf(g, id)) + '</b> 踩 ' + esc(names(g, a)) + '</div>');
    });
    Object.keys(res.speech.defendOut).forEach(function (id) {
      var d2 = res.speech.defendOut[id];
      if (d2 && d2.length) accLines.push('<div class="line"><b>' + esc(nameOf(g, id)) + '</b> 保 ' + esc(names(g, d2)) + '</div>');
    });
    Object.keys(res.speech.claims).forEach(function (id) {
      var c = res.speech.claims[id];
      var rl = c.claim === 'percival_view' ? '派西维尔视野' : (E.ROLES[c.claim] ? E.ROLES[c.claim].label : c.claim);
      accLines.push('<div class="line"><b>' + esc(nameOf(g, id)) + '</b> 声明 ' + esc(rl) +
        (c.targets && c.targets.length ? '：' + esc(names(g, c.targets)) : '') + '</div>');
    });
    if (accLines.length) {
      html += '<section class="card"><h2 class="h2">发言线索</h2>' + accLines.join('') +
        '<p class="hint">这些踩 / 保已经计入上面的概率：被多人踩的人嫌疑上升，被保的人下降。</p></section>';
    }

    // 矛盾
    if (res.contradictions.length) {
      html += '<section class="card warn-card"><h2 class="h2">矛盾点</h2>' +
        res.contradictions.map(function (c) { return '<div class="line">! ' + esc(c.text) + '</div>'; }).join('') +
        '</section>';
    }

    // 建议
    if (res.notes.length) {
      html += '<section class="card"><h2 class="h2">建议</h2>' +
        res.notes.map(function (t) { return '<div class="line note">· ' + esc(t) + '</div>'; }).join('') +
        '</section>';
    }

    // 复盘
    var revKeys = Object.keys(g.revealed || {});
    if (revKeys.length) {
      html += renderReview(g, res);
    }

    // 操作
    html += '<section class="card actions-card">' +
      '<button class="btn primary" data-act="copy-report">复制分析文本</button>' +
      '<button class="btn" data-act="ai-prompt">生成 AI 提示词</button>' +
      '</section>';

    if (ui.showPrompt) {
      html += '<section class="card"><h2 class="h2">喂给 AI 的提示词</h2>' +
        '<p class="hint">复制后直接粘到任意大模型（ChatGPT / 豆包 / DeepSeek 均可），它会基于你的记录做更深的策略分析。</p>' +
        '<textarea class="ta mono" rows="10" readonly>' + esc(ui.promptText) + '</textarea>' +
        '<button class="btn primary" data-act="copy-prompt">复制提示词</button>' +
        '</section>';
    }

    html += '<div class="foot">概率由本地模型推算，仅供参考。<br>记录越完整（每轮队伍 + 每人票 + 结果），结论越准。</div>';
    return html;
  }

  function renderEvidence(g, res) {
    var top = res.evilRank[0];
    if (!top) return '';
    var ev = res.evidence && res.evidence[top.id];
    if (!ev) return '';
    var items = (ev.missions || []).filter(function (m) { return Math.abs(m.support) >= 0.12; }).slice(0, 3);
    var body = items.map(function (m) {
      var pos = m.support > 0;
      return '<div class="ev-row">' +
        '<span class="ev-tag ' + (pos ? 'plus' : 'minus') + '">' + (pos ? '+' : '−') + '</span>' +
        '<span><b>第 ' + m.index + ' 轮</b>' + (m.observedFail ? '失败' : '成功') +
        ' · 坏人假设下该队平均 ' + m.kE.toFixed(1) + ' 个坏人，好人假设下 ' + m.kG.toFixed(1) + ' 个' +
        ' <span class="' + (pos ? 'text-evil' : 'text-good') + '">' + (pos ? '→ 支持他是坏人' : '→ 反倒支持他是好人') + '</span></span>' +
        '</div>';
    }).join('');
    if (!items.length) {
      body = '<div class="line">目前没有哪一轮能明显区分他。他只是相对没那么干净，多记两轮再看。</div>';
    }
    return '<section class="card"><h2 class="h2">为什么是 ' + esc(top.name) + ' 最可疑</h2>' + body +
      '<p class="hint">这里比较的是「假设他是坏人」与「假设他是好人」下，各轮任务的坏人数期望。差得越大，这一轮越关键。</p></section>';
  }

  function renderRoleGuess(g, res) {
    var rg = res.roleGuess || {};
    var sc = res.sideCounts || { good: 1, evil: 1 };
    var goodBase = 1 / Math.max(1, sc.good);
    var evilBase = 1 / Math.max(1, sc.evil);
    var rows = [];
    if (rg.sorcerer && rg.sorcerer.length) {
      rows.push({ label: '好术士', list: rg.sorcerer.slice(0, 3), base: goodBase });
    }
    if (rg.sorcererEvil && rg.sorcererEvil.length) {
      rows.push({ label: '坏术士', list: rg.sorcererEvil.slice(0, 3), base: evilBase });
    }
    if (rg.red && rg.red.length) rows.push({ label: '红兰斯洛特', list: rg.red.slice(0, 2), base: evilBase });
    if (rg.blue && rg.blue.length) rows.push({ label: '蓝兰斯洛特', list: rg.blue.slice(0, 2), base: goodBase });
    if (!rows.length) return '';

    var anySignal = rows.some(function (r) { return r.list[0].p > r.base * 1.25; });

    var body = rows.map(function (r) {
      var strong = r.list[0].p > r.base * 1.25;
      return '<div class="rg-row"><div class="rg-label">' + esc(r.label) +
        ' <span class="muted">均摊约 ' + pct(r.base) + '</span>' +
        (strong ? '' : ' <span class="muted">· 线索弱</span>') + '</div>' +
        r.list.map(function (x) {
          return '<div class="rank-row"><span class="rank-name">' + esc(x.name) + '</span>' +
            '<div class="bar"><i class="' + (strong ? 'warm' : 'cool') + '" style="width:' + Math.max(2, x.p * 100) + '%"></i></div>' +
            '<span class="rank-p">' + pct(x.p) + '</span></div>';
        }).join('') + '</div>';
    }).join('');

    return '<section class="card"><h2 class="h2">角色推断' +
      (anySignal ? '' : ' <span class="tag">线索较弱</span>') + '</h2>' + body +
      '<p class="hint">这是「谁最像那个角色」，不是「谁一定是」。数值明显高于均摊值才有参考价值。' +
      (anySignal ? '' : '角色线索通常要等到"某个结果只能用反转解释"时才会凸显。') + '</p></section>';
  }

  function renderReview(g, res) {
    var truthEvil = [];
    var truthMerlin = null;
    Object.keys(g.revealed).forEach(function (id) {
      var r = g.revealed[id];
      if (E.ROLES[r] && E.ROLES[r].side === 'evil') truthEvil.push(id);
      if (r === 'merlin') truthMerlin = id;
    });
    if (!truthEvil.length) return '';
    var k = truthEvil.length;
    var topk = res.evilRank.slice(0, k).map(function (e) { return e.id; });
    var hit = truthEvil.filter(function (id) { return topk.indexOf(id) >= 0; }).length;
    var merlinHit = truthMerlin && res.merlinRank.length && res.merlinRank[0].id === truthMerlin;

    return '<section class="card review-card"><h2 class="h2">复盘对照</h2>' +
      '<div class="line">真实坏人：<b>' + esc(truthEvil.map(function (id) { return nameOf(g, id); }).join('、')) + '</b></div>' +
      '<div class="line">引擎前 ' + k + ' 嫌疑人命中：<b>' + hit + ' / ' + k + '</b></div>' +
      (truthMerlin ? '<div class="line">梅林是 <b>' + esc(nameOf(g, truthMerlin)) + '</b>，引擎' + (merlinHit ? '✅ 猜中' : '❌ 没猜中') + '</div>' : '') +
      '</section>';
  }

  /* ================= 攻略页 ================= */

  function renderGuide(g) {
    var C = window.AvalonCoach;
    if (!C) return '';
    var pbAll = C.PLAYBOOK;
    var myRole = (g.myRole && pbAll[g.myRole]) ? g.myRole : null;
    var sel = ui.guideRole || myRole || 'merlin';
    if (!pbAll[sel]) sel = 'merlin';
    var pb = pbAll[sel];

    function chips(list) {
      return list.map(function (k) {
        var on = (k === sel);
        var mine = (k === myRole);
        return '<button class="chip' + (on ? ' on' : '') + '" data-act="guide-role" data-k="' + k + '">' +
          esc(pbAll[k].label) + (mine ? ' ·我' : '') + '</button>';
      }).join('');
    }

    var html = '<section class="card">' +
      '<h2 class="h2">角色手册</h2>' +
      '<div class="chips small">' + chips(C.ROLE_LIST.good) + '</div>' +
      '<div class="chips small" style="margin-top:6px">' + chips(C.ROLE_LIST.evil) + '</div>' +
      '<p class="hint">带「·我」的是你这一把的身份。点任意角色可查看它的打法。</p>' +
      '</section>';

    html += '<section class="card coach-card">' +
      '<div class="coach-head"><span class="coach-role ' + (pb.side === 'evil' ? 'evil' : 'good') + '">' + esc(pb.label) + '</span>' +
        '<span class="coach-side">' + (pb.side === 'evil' ? '坏人阵营' : '好人阵营') + '</span></div>' +
      '<div class="coach-line"><b>目标</b>' + esc(pb.goal) + '</div>' +
      '<div class="coach-line"><b>你知道</b>' + esc(pb.info) + '</div>' +
      '<div class="coach-core">' + esc(pb.core) + '</div>' +
      '<div class="book-sec">该做</div>' +
        pb.dos.map(function (x) { return '<div class="talk-line">· ' + esc(x) + '</div>'; }).join('') +
      '<div class="book-sec avoid">不该做</div>' +
        pb.donts.map(function (x) { return '<div class="talk-line">· ' + esc(x) + '</div>'; }).join('') +
      '<div class="book-sec">常用话术</div>' +
        pb.lines.map(function (x) { return '<div class="talk-line">「' + esc(x) + '」</div>'; }).join('') +
      '</section>';

    html += '<section class="card"><h2 class="h2">通用战术</h2>' +
      C.GENERAL.map(function (sec) {
        return '<div class="guide-sec">' + esc(sec.title) + '</div>' +
          sec.lines.map(function (l) { return '<div class="talk-line">· ' + esc(l) + '</div>'; }).join('');
      }).join('') + '</section>';

    return html;
  }

  /* ================= 设置页 ================= */

  function renderSetting(g) {
    var roleOpts = [['', '未指定']].concat(E.ROLE_ORDER.map(function (r) { return [r, E.ROLES[r].label]; }));

    var seats = g.players.map(function (p, i) {
      return '<div class="seat">' +
        '<span class="seat-no">' + (i + 1) + '</span>' +
        '<input class="seat-input" data-act="rename" data-id="' + p.id + '" value="' + esc(p.name) + '" maxlength="8" />' +
        '<select class="mini-select" data-act="reveal" data-id="' + p.id + '">' +
          roleOpts.map(function (o) {
            return '<option value="' + o[0] + '"' + (((g.revealed || {})[p.id] || '') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') +
        '</select>' +
        '</div>';
    }).join('');

    var selfOpts = '<option value="">不指定</option>' + g.players.map(function (p) {
      return '<option value="' + p.id + '"' + (g.selfId === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>';
    }).join('');

    var ro = roleOptsOf(g);
    var sc = E.sideCounts(g.roles);
    var uses = g.sorcUses || 99;
    var usesOpts = [['99', '不限次数（想反就反）'], ['1', '每局只能反转 1 次']].map(function (x) {
      return '<option value="' + x[0] + '"' + (String(uses) === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
    }).join('');
    var swapOpts = '<option value="">未互换</option>';
    for (var w = 1; w <= 5; w++) {
      swapOpts += '<option value="' + w + '"' + (g.lancelotSwapRound === w ? ' selected' : '') + '>第 ' + w + ' 轮后互换</option>';
    }

    return '<section class="card">' +
        '<h2 class="h2">玩家 & 真实身份（复盘用）</h2>' +
        '<p class="hint">右侧可选填真实身份，只在「复盘对照」里用，不参与推断。</p>' +
        '<div class="seats">' + seats + '</div>' +
      '</section>' +
      '<section class="card">' +
        '<h2 class="h2">角色配置</h2>' +
        '<div class="chips small">' +
          '<button class="chip' + (ro.sorcGood ? ' on' : '') + '" data-act="set-sorcg">好术士</button>' +
          '<button class="chip' + (ro.sorcEvil ? ' on' : '') + '" data-act="set-sorce">坏术士</button>' +
          '<button class="chip' + (ro.lancelot ? ' on' : '') + '" data-act="set-lancelot">红蓝兰斯洛特</button>' +
        '</div>' +
        '<div class="meta-line" style="text-align:left;margin-top:8px">' +
          E.roleSummary(g.roles) + '<br><b>好人 ' + sc.good + ' · 坏人 ' + sc.evil + '</b>' +
          (sc.good + sc.evil !== g.playerCount ? ' <span class="text-evil">（与人数不符）</span>' : '') +
        '</div>' +
        ((ro.sorcGood || ro.sorcEvil) ? '<h2 class="h2 mt">术士反转次数</h2><select class="select" data-act="set-sorcuses">' + usesOpts + '</select>' +
          '<p class="hint">这个设置直接决定推断精度：限定 1 次时，一次异常结果只能解释一次；不限次数则几乎所有结果都能被“反转”解释，结论会明显变弱。</p>' : '') +
        (ro.lancelot ? '<h2 class="h2 mt">兰斯洛特互换</h2><select class="select" data-act="set-swap">' + swapOpts + '</select>' +
          '<p class="hint">互换一旦发生，之后的任务按互换后的阵营推算；之前“洗干净”的人会重新变得可疑。</p>' : '') +
        '<p class="hint">中途改配置只影响推断，不会删掉已记的任务。</p>' +
      '</section>' +
      '<section class="card">' +
        '<h2 class="h2">我是谁</h2>' +
        '<select class="select" data-act="set-self">' + selfOpts + '</select>' +
        '<h2 class="h2 mt">我拿到的角色</h2>' +
        '<select class="select" data-act="set-role">' + roleOptionsHtml(g.myRole || '') + '</select>' +
        visionEditorHtml(g.myRole, g.mySeen || [], g.myTeam || [], 'set', g.players, g.selfId) +
        '<p class="hint">填上角色和视野，分析页最上面的「教练」才能给出这一把的具体打法。</p>' +
      '</section>' +
      '<section class="card">' +
        '<h2 class="h2">数据</h2>' +
        '<button class="btn" data-act="export">导出本局 JSON</button>' +
        '<button class="btn" data-act="export-all">导出全部对局（备份）</button>' +
        '<button class="btn" data-act="import">导入 JSON</button>' +
        '<button class="btn danger" data-act="new-game">开新的一局</button>' +
        '<button class="btn ghost" data-act="reset-all">清空全部数据</button>' +
        '<p class="hint">当前版本 ' + APP_VERSION + ' · 如果界面跟预期不一样，下拉刷新一次即可。</p>' +
      '</section>' +
      '<section class="card tip-card">' +
        '<h2 class="h2">玩法建议</h2>' +
        '<div class="line">1. 每轮先把「谁上车」记下来，再看谁投了赞成/反对。</div>' +
        '<div class="line">2. 任务结束后尽量不看牌面——选「张数未知」，引擎能多算一层“结果是否被反转”。</div>' +
        '<div class="line">3. 听到「我是梅林」「我保 X」这类话，立刻到「发言」页点两下记上。</div>' +
        '<div class="line">4. 自己是好人就把「我是谁」选上，引擎会直接排除你。</div>' +
        '<div class="line">5. 红蓝兰斯洛特互换后，记得回设置页选上“第几轮后互换”。</div>' +
      '</section>';
  }

  /* ================= 渲染入口 ================= */

  var _lastTab = null;
  var _lastGame = null;

  function render() {
    var g = currentGame();
    var app = document.getElementById('app');
    // 同页面重绘时保持滚动位置（现场点一下选人/选票，页面不能跳回顶部）
    var keepScroll = (_lastTab === ui.tab) && (_lastGame === (g ? g.id : null));
    var y = window.scrollY || window.pageYOffset || 0;
    _lastTab = ui.tab;
    _lastGame = g ? g.id : null;

    if (!g) {
      app.innerHTML = renderSetup() + '<div id="toast" class="toast"></div>';
      window.scrollTo(0, keepScroll ? y : 0);
      return;
    }
    var body = '';
    if (ui.tab === 'board') body = renderBoard(g);
    else if (ui.tab === 'talk') body = renderTalk(g);
    else if (ui.tab === 'analysis') body = renderAnalysis(g);
    else if (ui.tab === 'guide') body = renderGuide(g);
    else body = renderSetting(g);

    app.innerHTML = renderHeader(g) + '<main class="main">' + body + '</main>' +
      renderTabbar() + '<div id="toast" class="toast"></div>';
    if (ui.toast) {
      var el = document.getElementById('toast');
      if (el) { el.textContent = ui.toast; el.classList.add('show'); }
    }
    // 换页签回到顶部；同页签重绘保持原来的阅读位置
    window.scrollTo(0, keepScroll ? y : 0);
  }

  /* ================= 交互 ================= */

  function draft(g) {
    if (!g.draft) g.draft = { step: 'team', team: [], votes: {}, attempts: [] };
    return g.draft;
  }

  function commitAttempt(g, outcome, failRaw) {
    var d = draft(g);
    var idx = g.missions.length + 1;
    var size = E.missionSize(g.playerCount, idx);
    var failsRequired = E.failsRequired(g.playerCount, idx);

    var failCount = null;
    if (outcome === 'fail') {
      if (failRaw !== undefined && failRaw !== null && failRaw !== 'unknown' && failRaw !== '') {
        failCount = parseInt(failRaw, 10);
        if (isNaN(failCount)) failCount = null;
      }
    } else if (outcome === 'success') {
      // 有术士时，“成功”也可能是被反转的，不能记成 0 张失败
      failCount = sorcOn(g) ? null : 0;
    }

    var attempt = {
      team: d.team.slice(),
      votes: Object.assign({}, d.votes),
      approved: outcome !== 'rejected',
    };
    var attempts = (d.attempts || []).concat([attempt]);

    if (outcome === 'rejected') {
      if (attempts.length >= 5) {
        g.missions.push({ index: idx, size: size, failsRequired: failsRequired, attempts: attempts, outcome: 'rejected', failCount: 0 });
        g.draft = { step: 'team', team: [], votes: {}, attempts: [] };
        toast('连续 5 次被否决，坏人获胜');
      } else {
        g.draft = { step: 'team', team: [], votes: {}, attempts: attempts };
        toast('第 ' + attempts.length + ' 次提案被否决');
      }
    } else {
      g.missions.push({
        index: idx, size: size, failsRequired: failsRequired, attempts: attempts,
        outcome: outcome, failCount: outcome === 'fail' ? failCount : (outcome === 'success' ? failCount : 0),
      });
      g.draft = { step: 'team', team: [], votes: {}, attempts: [] };
      ui.tab = 'analysis';
      toast(outcome === 'success' ? '任务成功' : '任务失败，坏人 +1 分');
    }
    saveStore();
    render();
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!t) return;
    var act = t.dataset.act;
    var g = currentGame();

    // ---- 开局页 ----
    if (act === 'count-' || act === 'count+') {
      var c = ui.setup.count + (act === 'count+' ? 1 : -1);
      ui.setup.count = Math.max(5, Math.min(10, c));
      render();
      return;
    }
    if (act === 'setup-sorcg') { ui.setup.roleOpts.sorcGood = !ui.setup.roleOpts.sorcGood; render(); return; }
    if (act === 'setup-sorce') { ui.setup.roleOpts.sorcEvil = !ui.setup.roleOpts.sorcEvil; render(); return; }
    if (act === 'setup-lancelot') { ui.setup.roleOpts.lancelot = !ui.setup.roleOpts.lancelot; render(); return; }
    if (act === 'setup-seen' || act === 'setup-team') {
      var arrS = act === 'setup-team' ? ui.setup.myTeam : ui.setup.mySeen;
      var idS = t.dataset.id;
      var iS = arrS.indexOf(idS);
      if (iS >= 0) arrS.splice(iS, 1);
      else {
        if (ui.setup.myRole === 'percival' && arrS.length >= 2) arrS.shift();
        arrS.push(idS);
      }
      render();
      return;
    }
    if (act === 'start') {
      if (ui.setup.myRole && !ui.setup.selfId) { toast('先在「我是谁」里选上你的位置'); return; }
      if (ui.setup.myRole === 'percival' && ui.setup.mySeen.length && ui.setup.mySeen.length !== 2) {
        toast('派西维尔要正好选 2 个人'); return;
      }
      var names = [];
      for (var i = 0; i < ui.setup.count; i++) {
        var nm = (ui.setup.names[i] || '').trim();
        names.push(nm || ('玩家' + (i + 1)));
      }
      var ng = E.defaultGame(ui.setup.count, names, ui.setup.roleOpts);
      ng.selfId = ui.setup.selfId || null;
      if (ui.setup.myRole) {
        ng.myRole = ui.setup.myRole;
        ng.mySeen = ui.setup.mySeen.slice();
        ng.myTeam = ui.setup.myTeam.slice();
      }
      ng.name = '对局 ' + new Date().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      store.games.unshift(ng);
      store.activeId = ng.id;
      ui.tab = 'board';
      saveStore();
      render();
      return;
    }
    if (act === 'open-game') {
      store.activeId = t.dataset.id;
      ui.tab = 'board';
      saveStore();
      render();
      return;
    }
    if (act === 'del-game') {
      if (!window.confirm('删除这一局的记录？删了就找不回来了。')) return;
      var delId = t.dataset.id;
      store.games = store.games.filter(function (x) { return x.id !== delId; });
      if (store.activeId === delId) store.activeId = null;
      _cacheKey = null; _cacheRes = null;
      saveStore();
      render();
      toast('已删除');
      return;
    }

    if (!g) return;

    // ---- 导航 ----
    if (act === 'tab') {
      ui.tab = t.dataset.tab;
      ui.showPrompt = false;
      render();
      return;
    }
    if (act === 'guide-role') {
      ui.guideRole = t.dataset.k;
      render();
      return;
    }

    // ---- 对局 ----
    if (act === 'toggle-team') {
      var d = draft(g);
      var id = t.dataset.id;
      var pos = d.team.indexOf(id);
      var size = E.missionSize(g.playerCount, g.missions.length + 1);
      if (pos >= 0) d.team.splice(pos, 1);
      else if (d.team.length < size) d.team.push(id);
      saveStore();
      render();
      return;
    }
    if (act === 'to-votes') {
      var d2 = draft(g);
      if (d2.team.length !== E.missionSize(g.playerCount, g.missions.length + 1)) return;
      d2.step = 'votes';
      saveStore();
      render();
      return;
    }
    if (act === 'apply-team') {
      var dz = draft(g);
      var CA = window.AvalonCoach;
      if (!CA) return;
      var ca = CA.build(g, analyzeCached(g));
      if (!ca || !ca.ok || !ca.team) { toast('暂时没有可用的推荐阵容'); return; }
      var want = E.missionSize(g.playerCount, g.missions.length + 1);
      var valid = ca.team.ids.filter(function (id) {
        return g.players.some(function (p) { return p.id === id; });
      }).slice(0, want);
      if (valid.length !== want) { toast('推荐阵容与当前人数不符，请手动选'); return; }
      dz.team = valid;
      saveStore();
      render();
      toast('已按建议选队，可再手动调整');
      return;
    }
    if (act === 'back-team') {
      var d3 = draft(g);
      d3.step = 'team';
      saveStore();
      render();
      return;
    }
    if (act === 'vote') {
      var d4 = draft(g);
      var pid = t.dataset.id;
      var v = t.dataset.v;
      if (!v) delete d4.votes[pid];
      else d4.votes[pid] = v;
      saveStore();
      render();
      return;
    }
    if (act === 'submit-votes') {
      var d5 = draft(g);
      var any = Object.keys(d5.votes).length;
      if (!any && !window.confirm('一个票都没记，确定继续？')) return;
      d5.step = 'result';
      saveStore();
      render();
      return;
    }
    if (act === 'result') {
      var outcome = t.dataset.outcome;
      commitAttempt(g, outcome, t.dataset.fail);
      return;
    }
    if (act === 'undo-mission') {
      var mi = parseInt(t.dataset.idx, 10);
      if (mi !== g.missions.length) return;
      if (!window.confirm('撤销第 ' + mi + ' 轮的记录？')) return;
      g.missions.pop();
      g.draft = { step: 'team', team: [], votes: {}, attempts: [] };
      saveStore();
      render();
      toast('已撤销第 ' + mi + ' 轮');
      return;
    }

    // ---- 发言 ----
    if (act === 'sp-speaker') { ui.speech.speaker = t.dataset.id; render(); return; }
    if (act === 'sp-kind') {
      ui.speech.kind = t.dataset.k;
      if (ui.speech.kind !== 'claim') ui.speech.claim = '';
      ui.speech.targets = [];
      render();
      return;
    }
    if (act === 'sp-target') {
      var tid = t.dataset.id;
      var arr = ui.speech.targets;
      var idx2 = arr.indexOf(tid);
      if (idx2 >= 0) arr.splice(idx2, 1);
      else {
        if (ui.speech.claim === 'percival_view' && arr.length >= 2) arr.shift();
        arr.push(tid);
      }
      render();
      return;
    }
    if (act === 'sp-save' || act === 'sp-save-next') {
      var sp = ui.speech;
      if (sp.kind === 'claim' && !sp.claim) { toast('先选择要声明的身份'); return; }
      if (sp.kind === 'claim' && sp.claim === 'percival_view' && sp.targets.length !== 2) {
        toast('派西维尔视野必须选 2 个人'); return;
      }
      if ((sp.kind === 'accuse' || sp.kind === 'defend') && !sp.targets.length) {
        toast('选一下踩/保的对象'); return;
      }
      g.speeches.push({
        id: uid('s'),
        speaker: sp.speaker,
        kind: sp.kind,
        claim: sp.kind === 'claim' ? sp.claim : '',
        targets: sp.targets.slice(),
        text: (sp.text || '').trim(),
        round: g.missions.length + 1,
      });
      ui.speech.targets = [];
      ui.speech.text = '';
      if (sp.kind !== 'claim') ui.speech.claim = '';
      if (act === 'sp-save-next') {
        // 现场通常按座位顺序发言，记完自动轮到下一位，少点一次
        var at = -1;
        for (var q = 0; q < g.players.length; q++) if (g.players[q].id === sp.speaker) at = q;
        if (at >= 0) ui.speech.speaker = g.players[(at + 1) % g.players.length].id;
      }
      saveStore();
      toast(act === 'sp-save-next' ? '已记录，轮到下一位' : '已记录');
      render();
      return;
    }
    if (act === 'sp-del') {
      var sid = t.dataset.id;
      g.speeches = g.speeches.filter(function (x) { return x.id !== sid; });
      saveStore();
      render();
      return;
    }

    // ---- 分析 ----
    if (act === 'copy-report') {
      var r1 = analyzeCached(g);
      copyText(E.buildTextReport(g, r1));
      return;
    }
    if (act === 'ai-prompt') {
      var r2 = analyzeCached(g);
      ui.promptText = E.buildAIPrompt(g, r2);
      ui.showPrompt = true;
      render();
      var ta = document.querySelector('textarea.mono');
      if (ta) ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (act === 'copy-prompt') { copyText(ui.promptText || ''); return; }

    if (act === 'set-sorcg' || act === 'set-sorce' || act === 'set-lancelot') {
      var ro = roleOptsOf(g);
      if (act === 'set-sorcg') ro.sorcGood = !ro.sorcGood;
      else if (act === 'set-sorce') ro.sorcEvil = !ro.sorcEvil;
      else ro.lancelot = !ro.lancelot;
      g.roles = E.buildRoles(g.playerCount, ro);
      if (!swapOn(g)) g.lancelotSwapRound = null;
      saveStore();
      render();
      toast('角色配置已更新');
      return;
    }
    if (act === 'set-seen' || act === 'set-team') {
      var arrG = act === 'set-team' ? (g.myTeam = g.myTeam || []) : (g.mySeen = g.mySeen || []);
      var idG = t.dataset.id;
      var iG = arrG.indexOf(idG);
      if (iG >= 0) arrG.splice(iG, 1);
      else {
        if (g.myRole === 'percival' && arrG.length >= 2) arrG.shift();
        arrG.push(idG);
      }
      saveStore(); render(); return;
    }
    if (act === 'export') {
      var blob = new Blob([JSON.stringify(g, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = (g.name || 'avalon') + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast('已导出');
      return;
    }
    if (act === 'export-all') {
      // 数据只存在这台手机上，提供整包备份
      var payload = {
        app: 'avalon', schema: 1, exportedAt: new Date().toISOString(),
        games: store.games,
      };
      var b2 = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      var u2 = URL.createObjectURL(b2);
      var a2 = document.createElement('a');
      var d2 = new Date();
      var stamp = d2.getFullYear() + String(d2.getMonth() + 1).padStart(2, '0') + String(d2.getDate()).padStart(2, '0');
      a2.href = u2;
      a2.download = 'avalon-backup-' + stamp + '.json';
      document.body.appendChild(a2);
      a2.click();
      document.body.removeChild(a2);
      setTimeout(function () { URL.revokeObjectURL(u2); }, 1000);
      toast('已导出 ' + store.games.length + ' 局');
      return;
    }
    if (act === 'import') {
      var inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'application/json,.json';
      inp.onchange = function () {
        var f = inp.files && inp.files[0];
        if (!f) return;
        var rd = new FileReader();
        rd.onload = function () {
          try {
            var o = JSON.parse(String(rd.result));
            // 兼容：单局对象 / 整包 {games:[...]} / 数组
            var list = Array.isArray(o) ? o : (o && Array.isArray(o.games) ? o.games : (o && Array.isArray(o.players) ? [o] : null));
            if (!list) throw new Error('bad');
            var added = 0;
            list.forEach(function (x) {
              var ng = normalizeGame(x);
              if (!ng) return;
              if (store.games.some(function (y) { return y.id === ng.id; })) ng.id = uid('g');
              store.games.unshift(ng);
              added++;
            });
            if (!added) throw new Error('bad');
            store.activeId = store.games[0].id;
            _cacheKey = null; _cacheRes = null;
            saveStore();
            render();
            toast('导入 ' + added + ' 局');
          } catch (err) { toast('文件格式不对'); }
        };
        rd.readAsText(f);
      };
      inp.click();
      return;
    }
    if (act === 'new-game') {
      if (!window.confirm('开新的一局？当前对局会保留在历史里。')) return;
      store.activeId = null;
      saveStore();
      render();
      return;
    }
    if (act === 'reset-all') {
      if (!window.confirm('清空全部数据？此操作不可恢复。')) return;
      store = { games: [], activeId: null };
      saveStore();
      render();
      return;
    }
  });

  /* ---- 输入类事件（不重绘，避免丢焦点） ---- */
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (!t.dataset || !t.dataset.act) return;
    var act = t.dataset.act;
    var g = currentGame();
    if (act === 'setup-name') {
      ui.setup.names[parseInt(t.dataset.i, 10)] = t.value;
      return;
    }
    if (act === 'sp-text') { ui.speech.text = t.value; return; }
    if (!g) return;
    if (act === 'rename') {
      var id = t.dataset.id;
      for (var i = 0; i < g.players.length; i++) if (g.players[i].id === id) g.players[i].name = t.value.trim() || ('玩家' + (i + 1));
      saveStore();
      return;
    }
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!t.dataset || !t.dataset.act) return;
    var act = t.dataset.act;
    var g = currentGame();
    if (act === 'setup-self') { ui.setup.selfId = t.value || null; render(); return; }
    if (act === 'setup-role') {
      ui.setup.myRole = t.value || null;
      ui.setup.mySeen = [];
      ui.setup.myTeam = [];
      render();
      return;
    }
    if (act === 'set-role') {
      if (!g) return;
      g.myRole = t.value || null;
      g.mySeen = []; g.myTeam = [];
      saveStore(); render(); return;
    }
    if (act === 'sp-claim') {
      ui.speech.claim = t.value;
      ui.speech.targets = [];
      render();
      return;
    }
    if (!g) return;
    if (act === 'set-self') { g.selfId = t.value || null; saveStore(); render(); return; }
    if (act === 'set-swap') {
      g.lancelotSwapRound = t.value ? parseInt(t.value, 10) : null;
      saveStore(); render(); return;
    }
    if (act === 'set-sorcuses') {
      g.sorcUses = parseInt(t.value, 10) === 1 ? 1 : 99;
      saveStore(); render(); return;
    }
    if (act === 'reveal') {
      if (!g.revealed) g.revealed = {};
      g.revealed[t.dataset.id] = t.value || '';
      saveStore(); return;
    }
  });

  /* ================= 启动 ================= */

  var booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    // 若历史里有对局但没选中，不自动进入，交给用户选择
    if (store.activeId && !currentGame()) store.activeId = null;
    render();
    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('sw.js').catch(function () { /* 离线缓存非必需 */ });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
