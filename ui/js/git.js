/* Git sidebar: status, history, branches, stashes, sync. */
window.SF = window.SF || {};
window.SF.git = (function () {
  'use strict';

  var api = window.SF.api;
  var AUTO_PULL_KEY = 'sf-desk-git-autopull';
  var state = {
    info: null,
    status: [],
    log: [],
    branches: [],
    stashes: [],
    selected: Object.create(null),
    selectionInitialized: false,
    diffCommit: '',
    pendingAction: null,
    busy: false,
    autoPulled: false
  };

  function $(id) { return document.getElementById(id); }
  function hasApi() { return !!(api && api.available); }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function errorText(err) {
    if (!err) return '未知错误';
    if (typeof err === 'string') return err;
    return err.message || String(err);
  }

  function toast(message, kind) {
    if (window.SF.toast) window.SF.toast(message);
    var notice = $('git-notice');
    if (notice && kind !== 'silent') {
      notice.textContent = message;
      notice.className = 'git-notice' + (kind === 'error' ? ' error' : kind === 'warn' ? ' warn' : '');
      clearTimeout(notice._timer);
      notice._timer = setTimeout(function () {
        if (notice.textContent === message) notice.className = 'git-notice hidden';
      }, 7000);
    }
  }

  function fmtTime(seconds) {
    if (!seconds) return '';
    var d = new Date(seconds * 1000);
    var now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    if (sameDay) return pad(d.getHours()) + ':' + pad(d.getMinutes());
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function shortPath(path, max) {
    path = String(path || '');
    max = max || 46;
    if (path.length <= max) return path;
    return '…' + path.slice(path.length - max + 1);
  }

  function autoPullEnabled() {
    try { return localStorage.getItem(AUTO_PULL_KEY) === '1'; } catch (err) { return false; }
  }

  function setAutoPull(enabled) {
    try {
      if (enabled) localStorage.setItem(AUTO_PULL_KEY, '1');
      else localStorage.removeItem(AUTO_PULL_KEY);
    } catch (err) { /* storage may be unavailable */ }
  }

  function setBusy(value) {
    state.busy = !!value;
    ['git-refresh', 'git-fetch', 'git-pull', 'git-push', 'git-commit', 'git-stash'].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = state.busy;
    });
    var panel = $('git-panel');
    if (panel) panel.classList.toggle('git-busy', state.busy);
  }

  function updateBadge() {
    var badge = $('git-count');
    if (!badge) return;
    var count = state.status.length;
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.classList.toggle('hidden', count === 0);
  }

  function showEmpty(message) {
    var empty = $('git-empty');
    var content = $('git-content');
    var name = $('git-repo-name');
    var path = $('git-repo-path');
    if (empty) {
      empty.innerHTML = message || '当前工作区不在 Git 仓库内。<br>把工作区放进一个 Git 仓库后即可查看版本轨迹。';
      empty.classList.remove('hidden');
    }
    if (content) content.classList.add('hidden');
    if (name) name.textContent = '未检测到仓库';
    if (path) path.textContent = '—';
    var badge = $('git-count');
    if (badge) badge.classList.add('hidden');
    var sync = $('git-sync-pill');
    if (sync) { sync.className = 'git-sync-pill'; sync.textContent = '同步'; }
  }

  function renderRepo() {
    var info = state.info;
    var name = $('git-repo-name');
    var path = $('git-repo-path');
    var empty = $('git-empty');
    var content = $('git-content');
    if (!info || !info.isRepo) {
      showEmpty();
      return;
    }
    var rootName = info.root ? info.root.replace(/\\/g, '/').split('/').pop() : '仓库';
    if (name) name.textContent = rootName + (info.detached ? ' · detached' : '');
    if (path) path.textContent = info.root + (info.workspace && info.workspace !== info.root ? '  ←  ' + info.workspace : '');
    if (empty) empty.classList.add('hidden');
    if (content) content.classList.remove('hidden');
    var branch = $('git-branch-name');
    if (branch) {
      branch.textContent = info.detached
        ? 'detached @ ' + (info.head || '?')
        : (info.branch || '(未知分支)');
      branch.title = info.upstream ? 'upstream: ' + info.upstream : '';
    }
    var sync = $('git-sync-pill');
    if (sync) {
      sync.className = 'git-sync-pill';
      if (!info.upstream) {
        sync.textContent = '未设置上游';
      } else if (info.ahead && info.behind) {
        sync.textContent = '↑' + info.ahead + ' ↓' + info.behind;
        sync.classList.add('diverged');
      } else if (info.behind) {
        sync.textContent = '↓' + info.behind;
        sync.classList.add('behind');
      } else if (info.ahead) {
        sync.textContent = '↑' + info.ahead;
        sync.classList.add('ahead');
      } else {
        sync.textContent = '已同步';
      }
    }
    updateBadge();
  }

  function changeCode(entry) {
    if (entry.conflict) return 'UU';
    if (entry.untracked) return '??';
    var code = (entry.index || ' ') + (entry.worktree || ' ');
    return code === '  ' ? '--' : code;
  }

  function selectAll(value) {
    state.selectionInitialized = true;
    state.status.forEach(function (entry) {
      if (value) state.selected[entry.path] = true;
      else delete state.selected[entry.path];
    });
    renderChanges();
  }

  function renderChanges() {
    var box = $('git-changes');
    var count = $('git-change-count');
    if (count) count.textContent = String(state.status.length);
    if (!box) return;
    box.innerHTML = '';
    if (!state.status.length) {
      box.innerHTML = '<div class="git-empty-line">工作区没有未提交修改。</div>';
      return;
    }
    var all = state.status.every(function (entry) { return state.selected[entry.path]; });
    var head = document.createElement('div');
    head.className = 'git-row git-select-head';
    head.innerHTML = '<input type="checkbox" id="git-select-all"' + (all ? ' checked' : '') + '>' +
      '<span class="git-file">全选 · ' + state.status.length + ' 个文件</span>';
    box.appendChild(head);
    var selectAllBox = head.querySelector('#git-select-all');
    if (selectAllBox) selectAllBox.addEventListener('change', function () { selectAll(selectAllBox.checked); });

    state.status.forEach(function (entry) {
      var row = document.createElement('div');
      row.className = 'git-row';
      var checked = !!state.selected[entry.path];
      var code = changeCode(entry);
      var codeClass = entry.conflict ? ' conflict' : entry.untracked ? ' untracked' : entry.staged ? ' staged' : '';
      row.innerHTML =
        '<input type="checkbox" class="git-check-file"' + (checked ? ' checked' : '') + ' data-path="' + escapeHtml(entry.path) + '">' +
        '<span class="git-code' + codeClass + '" title="' + escapeHtml(code) + '">' + escapeHtml(code) + '</span>' +
        '<span class="git-file" title="' + escapeHtml(entry.origPath ? entry.origPath + ' → ' + entry.path : entry.path) + '">' +
        escapeHtml(shortPath(entry.path)) + '</span>' +
        '<button type="button" class="git-stage-toggle" title="' + (entry.staged ? '取消暂存' : '暂存') + '">' +
        (entry.staged ? '−' : '+') + '</button>';
      var check = row.querySelector('.git-check-file');
      check.addEventListener('change', function () {
        state.selectionInitialized = true;
        if (check.checked) state.selected[entry.path] = true;
        else delete state.selected[entry.path];
      });
      row.querySelector('.git-file').addEventListener('click', function () {
        openFileDiff(entry);
      });
      row.querySelector('.git-stage-toggle').addEventListener('click', function () {
        toggleStage(entry);
      });
      box.appendChild(row);
    });
  }

  function buildGraphRows(commits) {
    var lanes = [];
    return commits.map(function (commit) {
      var lane = lanes.indexOf(commit.hash);
      if (lane < 0) {
        lane = 0;
        while (lane < lanes.length && lanes[lane]) lane += 1;
        lanes[lane] = commit.hash;
      }
      var before = lanes.slice();
      var parents = commit.parents || [];
      lanes[lane] = parents[0] || null;
      parents.slice(1).forEach(function (parent) {
        if (lanes.indexOf(parent) >= 0) return;
        var free = lanes.indexOf(null);
        if (free < 0) { lanes.push(parent); free = lanes.length - 1; }
        lanes[free] = parent;
      });
      while (lanes.length && !lanes[lanes.length - 1]) lanes.pop();
      return { lane: lane, before: before, after: lanes.slice(), parents: parents };
    });
  }

  function graphSvg(row) {
    var laneCount = Math.max(row.before.length, row.after.length, row.lane + 1, 1);
    var x = function (i) { return 8 + i * 11; };
    var width = Math.max(18, 8 + laneCount * 11);
    var parts = [];
    for (var i = 0; i < laneCount; i += 1) {
      var hasBefore = !!row.before[i];
      var hasAfter = !!row.after[i];
      if (!hasBefore && !hasAfter) continue;
      var active = i === row.lane;
      parts.push('<line x1="' + x(i) + '" y1="0" x2="' + x(i) + '" y2="20" class="' +
        (active ? 'git-edge active' : 'git-edge') + '"/>');
    }
    for (var p = 1; p < row.parents.length; p += 1) {
      var target = row.after.indexOf(row.parents[p]);
      if (target < 0) continue;
      parts.push('<path d="M' + x(row.lane) + ' 10 C' + x(row.lane) + ' 16 ' + x(target) + ' 14 ' + x(target) + ' 20" class="git-edge merge"/>');
    }
    parts.push('<circle cx="' + x(row.lane) + '" cy="10" r="3.2" class="git-node' +
      (row.parents.length > 1 ? ' merge' : '') + '"/>');
    return '<svg class="git-graph-svg" width="' + width + '" height="20" viewBox="0 0 ' + width + ' 20" aria-hidden="true">' + parts.join('') + '</svg>';
  }

  function renderLog() {
    var box = $('git-log');
    if (!box) return;
    box.innerHTML = '';
    if (!state.log.length) {
      box.innerHTML = '<div class="git-empty-line">当前分支还没有提交。</div>';
      return;
    }
    var graphRows = buildGraphRows(state.log);
    state.log.forEach(function (commit, index) {
      var row = document.createElement('div');
      row.className = 'git-commit';
      var refs = (commit.refs || []).map(function (ref) {
        return '<span class="git-ref' + (ref.indexOf('HEAD') === 0 ? ' head' : '') + '">' + escapeHtml(ref) + '</span>';
      }).join('');
      row.innerHTML =
        '<span class="git-commit-graph">' + graphSvg(graphRows[index]) + '</span>' +
        '<span class="git-commit-main">' +
        '<span class="git-commit-subject">' + escapeHtml(commit.subject || '(无提交说明)') + '</span>' +
        '<span class="git-commit-meta">' + escapeHtml(commit.short) + ' · ' + escapeHtml(commit.author) + ' · ' + fmtTime(commit.time) + '</span>' +
        (refs ? '<span class="git-commit-refs">' + refs + '</span>' : '') +
        '</span>';
      row.addEventListener('click', function () { openCommitDiff(commit); });
      box.appendChild(row);
    });
  }

  function renderBranches() {
    var box = $('git-branches');
    if (!box) return;
    box.innerHTML = '';
    if (!state.branches.length) {
      box.innerHTML = '<div class="git-empty-line">没有分支。</div>';
      return;
    }
    state.branches.forEach(function (branch) {
      var row = document.createElement('div');
      row.className = 'git-branch-row' + (branch.current ? ' current' : '');
      row.innerHTML =
        '<span class="git-branch-label" title="' + escapeHtml(branch.name) + '">' +
        (branch.remote ? '☁ ' : '') + escapeHtml(branch.name) + '</span>' +
        (branch.current ? '<span class="git-ref head">当前</span>' : '<button type="button">切换</button>');
      if (!branch.current) {
        row.querySelector('button').addEventListener('click', function () {
          switchBranch(branch.name);
        });
      }
      box.appendChild(row);
    });
  }

  function renderStashes() {
    var box = $('git-stashes');
    if (!box) return;
    box.innerHTML = '';
    if (!state.stashes.length) {
      box.innerHTML = '<div class="git-empty-line">没有暂存记录。</div>';
      return;
    }
    state.stashes.forEach(function (stash) {
      var row = document.createElement('div');
      row.className = 'git-stash-row';
      row.innerHTML =
        '<span class="git-stash-label" title="' + escapeHtml(stash.selector + ' · ' + stash.date) + '">' +
        escapeHtml(stash.selector + ' · ' + stash.message) + '</span>' +
        '<button type="button" data-act="apply">应用</button>' +
        '<button type="button" data-act="pop">弹出</button>' +
        '<button type="button" data-act="drop">删除</button>';
      row.querySelector('[data-act=apply]').addEventListener('click', function () { stashAction('apply', stash.selector); });
      row.querySelector('[data-act=pop]').addEventListener('click', function () { stashAction('pop', stash.selector); });
      row.querySelector('[data-act=drop]').addEventListener('click', function () { stashAction('drop', stash.selector); });
      box.appendChild(row);
    });
  }

  var lastRefreshAt = 0;
  function panelVisible() {
    var panel = document.getElementById('git-panel');
    if (!panel || panel.classList.contains('hidden')) return false;
    return !!(panel.offsetParent || panel.getClientRects().length);
  }
  async function refresh(options) {
    options = options || {};
    if (!hasApi()) return;
    /* 启动/切工作区不再触发 git 命令：面板不可见时只置脏，等用户打开 Git 面板再查 */
    if (!options.force && !panelVisible()) return;
    if (!options.force && Date.now() - lastRefreshAt < 1500) return;
    lastRefreshAt = Date.now();
    if (state.busy && !options.force) return;
    try {
      var info = await api.gitRepoInfo();
      state.info = info;
      if (!info || !info.isRepo) {
        state.status = [];
        state.log = [];
        state.branches = [];
        state.stashes = [];
        renderRepo();
        renderChanges();
        renderLog();
        renderBranches();
        renderStashes();
        return;
      }
      if (options.fetch) {
        try { await api.gitFetch(); } catch (err) { toast('获取失败：' + errorText(err), 'warn'); }
        info = await api.gitRepoInfo();
        state.info = info;
      }
      var results = await Promise.all([
        api.gitStatus(),
        api.gitLog(80, !!(document.getElementById('git-log-all') || {}).checked),
        api.gitBranches(),
        api.gitStashList()
      ]);
      state.status = results[0] || [];
      state.log = results[1] || [];
      state.branches = results[2] || [];
      state.stashes = results[3] || [];
      var nextSelected = Object.create(null);
      state.status.forEach(function (entry) {
        if (!state.selectionInitialized || state.selected[entry.path]) nextSelected[entry.path] = true;
      });
      state.selected = nextSelected;
      state.selectionInitialized = state.status.length > 0;
      renderRepo();
      renderChanges();
      renderLog();
      renderBranches();
      renderStashes();
      if (options.fetch && state.info.behind > 0) {
        toast('远程有 ' + state.info.behind + ' 个新提交。', 'warn');
      }
      if (options.autoPull) autoPullIfNeeded();
    } catch (err) {
      toast('Git：' + errorText(err), 'error');
    }
  }

  async function autoPullIfNeeded() {
    if (!autoPullEnabled() || state.autoPulled) return;
    var info = state.info;
    if (!info || !info.isRepo || !info.upstream || info.behind === 0 || info.ahead > 0) return;
    state.autoPulled = true;
    try {
      var clean = await api.gitCleanCheck();
      if (!clean) return;
      setBusy(true);
      await api.gitPull();
      toast('已自动拉取远程更新。');
    } catch (err) {
      toast('自动拉取失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
      await refresh({ force: true });
    }
  }

  async function toggleStage(entry) {
    if (state.busy) return;
    setBusy(true);
    try {
      await api.gitStage([entry.path], !entry.staged);
      await refresh({ force: true });
    } catch (err) {
      toast('暂存失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function openFileDiff(entry) {
    try {
      var text = await api.gitDiff(entry.path, entry.staged && !entry.untracked);
      openDiff('文件差异 · ' + entry.path, text, '');
    } catch (err) {
      toast('读取差异失败：' + errorText(err), 'error');
    }
  }

  async function openCommitDiff(commit) {
    try {
      var text = await api.gitShow(commit.hash);
      openDiff('提交 ' + commit.short + ' · ' + commit.subject, text, commit.hash);
    } catch (err) {
      toast('读取提交失败：' + errorText(err), 'error');
    }
  }

  function openDiff(title, text, commitHash) {
    var modal = $('git-diff-modal');
    if (!modal) return;
    state.diffCommit = commitHash || '';
    var titleEl = $('git-diff-title');
    var body = $('git-diff-body');
    var switchBtn = $('git-diff-switch');
    if (titleEl) titleEl.textContent = title;
    if (body) body.textContent = text || '（无差异）';
    if (switchBtn) switchBtn.classList.toggle('hidden', !commitHash);
    modal.classList.remove('hidden');
  }

  function closeDiff() {
    var modal = $('git-diff-modal');
    if (modal) modal.classList.add('hidden');
    state.diffCommit = '';
  }

  async function switchCommit(commit) {
    if (!commit) return;
    closeDiff();
    await ensureCleanThen(async function () {
      setBusy(true);
      try {
        if (window.SF.appActions && window.SF.appActions.prepareGitSwitch) await window.SF.appActions.prepareGitSwitch();
        await api.gitCheckoutCommit(commit);
        await afterCheckout('已切换到提交 ' + commit.slice(0, 8));
      } catch (err) {
        toast('切换提交失败：' + errorText(err), 'error');
      } finally {
        setBusy(false);
      }
    });
  }

  async function switchBranch(branch) {
    if (!branch) return;
    await ensureCleanThen(async function () {
      setBusy(true);
      try {
        if (window.SF.appActions && window.SF.appActions.prepareGitSwitch) await window.SF.appActions.prepareGitSwitch();
        await api.gitSwitchBranch(branch);
        await afterCheckout('已切换到分支 ' + branch);
      } catch (err) {
        toast('切换分支失败：' + errorText(err), 'error');
      } finally {
        setBusy(false);
      }
    });
  }

  async function afterCheckout(message) {
    toast(message);
    await refresh({ force: true });
    if (window.SF.appActions && window.SF.appActions.reloadAfterGitChange) {
      try { await window.SF.appActions.reloadAfterGitChange(); } catch (err) { /* reload is best effort */ }
    }
  }

  function ensureCleanThen(action) {
    return api.gitCleanCheck().then(function (clean) {
      if (clean) return action();
      state.pendingAction = action;
      var modal = $('git-dirty-modal');
      if (modal) modal.classList.remove('hidden');
      return null;
    }).catch(function (err) {
      toast('检查工作区失败：' + errorText(err), 'error');
    });
  }

  async function resolveDirty(mode) {
    var modal = $('git-dirty-modal');
    if (modal) modal.classList.add('hidden');
    if (mode === 'cancel') { state.pendingAction = null; return; }
    if (mode === 'commit') {
      var message = $('git-message');
      if (message) message.focus();
      var details = $('git-panel');
      if (details) {
        var sections = details.querySelectorAll('details.git-section');
        if (sections[0]) sections[0].open = true;
      }
      return;
    }
    var action = state.pendingAction;
    if (!action) return;
    setBusy(true);
    try {
      await api.gitStashPush('TechWriter 切换前自动暂存');
      state.pendingAction = null;
      await action();
    } catch (err) {
      toast('暂存失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (state.busy) return;
    var files = Object.keys(state.selected);
    if (!files.length) { toast('请至少勾选一个文件。', 'warn'); return; }
    var messageEl = $('git-message');
    var message = messageEl ? messageEl.value.trim() : '';
    if (!message) { toast('请填写提交说明。', 'warn'); if (messageEl) messageEl.focus(); return; }
    var profile = window.SF.profile ? window.SF.profile.current() : null;
    var name = profile && profile.name && profile.name !== '未标注' ? profile.name : '';
    var email = profile && profile.email ? profile.email : '';
    if (!name || !email) {
      toast('请先在「设置 → 用户与 Git」填写名字和邮箱。', 'warn');
      return;
    }
    setBusy(true);
    try {
      var result = await api.gitCommit(files, message, name, email);
      if (messageEl) messageEl.value = '';
      state.selected = Object.create(null);
      state.selectionInitialized = false;
      toast('已提交 ' + (result && result.short ? result.short : '') + ' · ' + (result && result.subject ? result.subject : ''));
      await refresh({ force: true });
      var pending = state.pendingAction;
      if (pending) {
        state.pendingAction = null;
        await pending();
      }
    } catch (err) {
      toast('提交失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function stashAll() {
    if (state.busy) return;
    setBusy(true);
    try {
      await api.gitStashPush('TechWriter 手动暂存');
      toast('已暂存当前修改。');
      await refresh({ force: true });
    } catch (err) {
      toast('暂存失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function stashAction(action, selector) {
    if (state.busy) return;
    if (action === 'drop' && !window.confirm('删除 ' + selector + '？此操作不可撤销。')) return;
    setBusy(true);
    try {
      if (action === 'drop') await api.gitStashDrop(selector);
      else await api.gitStashApply(selector, action === 'pop');
      toast(action === 'drop' ? '已删除暂存。' : action === 'pop' ? '已弹出暂存。' : '已应用暂存。');
      await refresh({ force: true });
    } catch (err) {
      toast('暂存操作失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function networkAction(label, fn) {
    if (state.busy) return;
    setBusy(true);
    try {
      var result = await fn();
      toast((result || label + '完成。').toString().trim() || label + '完成。');
      await refresh({ force: true });
    } catch (err) {
      toast(label + '失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function bind() {
    var refreshBtn = $('git-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', function () { refresh({ force: true }); });
    var fetchBtn = $('git-fetch');
    if (fetchBtn) fetchBtn.addEventListener('click', function () { networkAction('获取', api.gitFetch); });
    var pullBtn = $('git-pull');
    if (pullBtn) pullBtn.addEventListener('click', function () { networkAction('拉取', api.gitPull); });
    var pushBtn = $('git-push');
    if (pushBtn) pushBtn.addEventListener('click', function () { networkAction('推送', api.gitPush); });
    var commitBtn = $('git-commit');
    if (commitBtn) commitBtn.addEventListener('click', commit);
    var stashBtn = $('git-stash');
    if (stashBtn) stashBtn.addEventListener('click', stashAll);
    var logAll = $('git-log-all');
    if (logAll) logAll.addEventListener('change', function () { refresh({ force: true }); });

    var diffClose = $('git-diff-close');
    if (diffClose) diffClose.addEventListener('click', closeDiff);
    var diffCancel = $('git-diff-cancel');
    if (diffCancel) diffCancel.addEventListener('click', closeDiff);
    var diffSwitch = $('git-diff-switch');
    if (diffSwitch) diffSwitch.addEventListener('click', function () { switchCommit(state.diffCommit); });
    var diffModal = $('git-diff-modal');
    if (diffModal) diffModal.addEventListener('click', function (e) { if (e.target === diffModal) closeDiff(); });

    var dirtyClose = $('git-dirty-close');
    if (dirtyClose) dirtyClose.addEventListener('click', function () { resolveDirty('cancel'); });
    var dirtyCancel = $('git-dirty-cancel');
    if (dirtyCancel) dirtyCancel.addEventListener('click', function () { resolveDirty('cancel'); });
    var dirtyCommit = $('git-dirty-commit');
    if (dirtyCommit) dirtyCommit.addEventListener('click', function () { resolveDirty('commit'); });
    var dirtyStash = $('git-dirty-stash');
    if (dirtyStash) dirtyStash.addEventListener('click', function () { resolveDirty('stash'); });
    var dirtyModal = $('git-dirty-modal');
    if (dirtyModal) dirtyModal.addEventListener('click', function (e) { if (e.target === dirtyModal) resolveDirty('cancel'); });

    document.addEventListener('sf:dock-panel-shown', function (event) {
      var detail = event && event.detail;
      if (detail && detail.id === 'git') refresh({ force: true });
    });
    document.addEventListener('keydown', function (e) {
      if (window.SF && SF.input && !SF.input.allowGlobal(e)) return;
      if (e.key !== 'Escape') return;
      if (diffModal && !diffModal.classList.contains('hidden')) closeDiff();
      if (dirtyModal && !dirtyModal.classList.contains('hidden')) resolveDirty('cancel');
    });
  }

  function onWorkspaceChanged() {
    state.autoPulled = false;
    state.selected = Object.create(null);
    state.selectionInitialized = false;
    state.info = null;
    /* 不自动 git fetch / status：工作区切换只标脏；面板可见时才在后台刷新 */
    if (panelVisible()) refresh({ force: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  return {
    refresh: refresh,
    onWorkspaceChanged: onWorkspaceChanged,
    autoPullEnabled: autoPullEnabled,
    setAutoPull: setAutoPull
  };
})();
