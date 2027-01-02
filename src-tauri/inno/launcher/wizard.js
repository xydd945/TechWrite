(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const cards = [...document.querySelectorAll('.card')];
  const header = document.querySelector('header');
  const stepList = document.querySelector('ol');
  const steps = [...document.querySelectorAll('li')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const host = window.ipc;
  let preview = !host;
  const send = (action, data = {}) => host?.postMessage(JSON.stringify({action, ...data}));
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  let current = 0, busy = false, shown = 0, target = 0, transition;
  let previewTimer, noticeTimer, turning = false;

  function notify(message) {
    clearTimeout(noticeTimer);
    $('notice').textContent = message;
    $('notice').hidden = !message;
    stepList.hidden = !!message;
    if (message) noticeTimer = setTimeout(() => notify(''), 6000);
  }

  // WebView2 transparency alone still intercepts desktop clicks. Describe
  // the three rounded outlines in physical pixels, including CSS tilt/scale.
  function syncOutline(inMotion = turning) {
    turning = inMotion;
    if (!host || !cards[0].offsetWidth) return;
    // Resizing or changing DPI mid-turn must keep the full swing in view.
    // The resting outlines below only describe 2D transforms.
    if (turning) return send('turn');
    const outlines = cards.map(card => {
      const rect = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      const m = new DOMMatrixReadOnly(style.transform);
      const r = parseFloat(style.borderTopLeftRadius);
      const x = card.offsetWidth / 2 - r, y = card.offsetHeight / 2 - r;
      return [[x,-y], [x,y], [-x,y], [-x,-y]].flatMap(([cx, cy], quadrant) =>
        Array.from({length: 11}, (_, i) => {
          const angle = (quadrant - 1 + i / 10) * Math.PI / 2;
          const u = cx + (r + 1) * Math.cos(angle);
          const v = cy + (r + 1) * Math.sin(angle);
          return [
            Math.round((rect.x + rect.width / 2 + u * m.a + v * m.c) * devicePixelRatio),
            Math.round((rect.y + rect.height / 2 + u * m.b + v * m.d) * devicePixelRatio)
          ];
        }));
    });
    send('outline', {outlines});
  }

  // Keep all three cards mounted. Change the stacking order at the narrowest
  // point of the outgoing card's turn, when its edge faces the viewer.
  async function moveTo(next) {
    const old = cards[current];
    const from = cards.map(card => getComputedStyle(card).transform);
    if (!reduced.matches) syncOutline(true);
    cards[next].prepend($('waves'), header);
    cards[next].append(stepList, $('notice'));
    current = next;
    cards.forEach((card, i) => {
      card.dataset.depth = (i - next + 3) % 3;
      card.inert = i !== next;
      steps[i].classList.toggle('past', i < next);
      if (i === next) steps[i].setAttribute('aria-current', 'step');
      else steps[i].removeAttribute('aria-current');
    });
    if (!reduced.matches) {
      const ease = 'cubic-bezier(.2,.75,.23,1)';
      const animations = cards.map((card, i) => {
        const end = getComputedStyle(card).transform;
        if (card === old) {
          const edge = 'translate3d(-44%,-12px,20px) rotateY(72deg) rotateZ(-9deg) scale(.84)';
          return card.animate([
            {transform: from[i], zIndex: 5, easing: 'cubic-bezier(.49,0,.66,1)'},
            {transform: edge, zIndex: 5, offset: .42},
            {transform: edge, zIndex: 0, offset: .421, easing: ease},
            {transform: end, zIndex: 0}
          ], 790);
        }
        return card.animate([{transform: from[i]}, {transform: end}],
                            {duration: 620, delay: i === next ? 135 : 60, easing: ease, fill: 'backwards'});
      });
      for (const child of old.children) {
        child.animate([{opacity: 1}, {opacity: 0}], {duration: 290, easing: 'ease-in'});
      }
      [...cards[next].children].forEach((child, i) => {
        const shared = child === header || child === stepList || child === $('waves');
        child.animate([{opacity: 0, translate: '0 13px'}, {opacity: 1, translate: '0 0'}],
                      {duration: 410, delay: shared ? 115 : 235 + (i - 2) * 45, easing: ease, fill: 'backwards'});
      });
      await Promise.all(animations.map(a => a.finished.catch(() => {})));
      syncOutline(false);
    }
    cards[next].querySelector('h1').focus({preventScroll: true});
  }

  function update(value) {
    target = Math.max(target, value);
    const stage = target >= 99 ? '正在完成安装' : target >= 1 ? '正在写入程序和资源文件' : '正在准备安装文件';
    if ($('stage').textContent !== stage) $('stage').textContent = stage;
  }

  async function complete(path, resetQueued) {
    await transition;
    const status = $('reset-result');
    status.hidden = typeof resetQueued !== 'boolean';
    if (!status.hidden) {
      status.classList.toggle('failed', !resetQueued);
      status.textContent = resetQueued ? '下次启动将恢复默认偏好' : '未能安排重置，原配置已保留';
    }
    update(100);
    $('destination').textContent = $('destination').title = path;
    if (!reduced.matches) await delay(430);
    shown = 100;
    paintProgress(shown, performance.now());
    await delay(reduced.matches ? 0 : 240);
    await moveTo(2);
    busy = false;
    $('close').disabled = false;
  }

  async function failed(message) {
    if (current === 1) {
      await transition;
      await moveTo(0);
    }
    busy = false;
    setPending(false);
    $('path').focus();
    notify(message);
  }

  // Only the HTML and standalone previews simulate progress. The installer
  // receives progress and an independent exit result from the native host.
  function previewInstall(path) {
    const start = performance.now();
    previewTimer = setInterval(() => {
      const elapsed = performance.now() - start;
      update(Math.min(99, Math.floor(elapsed / 52)));
      if (elapsed >= 5400) {
        clearInterval(previewTimer);
        complete(path);
      }
    }, 100);
  }

  let config = {}, label = '开始安装', needsConsent = false;
  const clean = s => s.trim().replace(/\//g, '\\').replace(/\\+$/, '');
  function refreshAccess() {
    const dir = clean($('path').value).toLowerCase();
    const system = (config.systemRoots || []).some(root => {
      const base = clean(root).toLowerCase();
      return dir === base || dir.startsWith(base + '\\');
    });
    const original = config.installedPath;
    const reset = original || config.personalDir;
    const moving = original && dir !== clean(original).toLowerCase();
    const scope = original && config.perUser ? '仅当前用户安装' : '为所有用户安装';
    needsConsent = !!(system && !moving && !config.admin && !preview);
    $('access').dataset.mode = moving ? 'move' : system ? 'admin' : 'user';
    $('access-hint').textContent = moving ? '更换位置前需先卸载现有版本'
      : system ? scope + (config.admin ? ' · 已有管理员权限' : ' · 需管理员授权')
      : original && !config.perUser ? '全机安装 · 请以管理员身份重装'
      : '仅当前用户安装';
    $('reset-dir').hidden = !reset || dir === clean(reset).toLowerCase();
    $('reset-dir').textContent = original ? '恢复原目录' : '使用个人目录';
    $('reset-dir').title = reset || '';
    $('start-icon').setAttribute('href', needsConsent ? '#shield' : '#arrow');
    $('start').firstElementChild.textContent = (needsConsent ? '授权并' : '') + label;
  }

  function setPending(pending) {
    $('location').setAttribute('aria-busy', String(pending));
    for (const el of $('location').elements) el.disabled = pending;
    $('close').disabled = pending;
    if (pending) {
      $('start').firstElementChild.textContent = needsConsent ? '等待 Windows 授权…' : '正在检查安装位置…';
    } else refreshAccess();
  }

  function setPath(value) {
    if (busy) return;
    $('path').value = value;
    notify('');
    refreshAccess();
    $('path').focus();
  }

  function configure(info) {
    config = info;
    preview = !host || info.preview === true;
    $('version').textContent = 'v' + info.version + (preview && host ? ' · 预览' : '');
    $('path').value = info.path;
    $('desktop').checked = info.desktop;
    $('reset-prefs').checked = false;
    $('uninstall').hidden = !info.installed;
    label = '开始安装';
    if (preview) {
      label = '预览安装';
      $('summary').textContent = '预览结束，未安装任何文件';
      $('launch').firstChild.textContent = '重新预览';
    } else if (info.installed) {
      label = info.installed === info.version ? '重新安装' : '更新 DigWriter';
      $('uninstall').title = '已安装 ' + info.installed;
    }
    refreshAccess();
  }

  function startProgress() {
    if (!busy || current !== 0) return;
    shown = target = 0;
    update(0);
    transition = moveTo(1);
  }

  window.setupEvent = event => {
    switch (event.type) {
      case 'config': configure(event); break;
      case 'path': setPath(event.path); break;
      case 'started': startProgress(); break;
      case 'progress': update(event.percent); break;
      case 'done': complete(event.path, event.resetQueued); break;
      case 'npcap': {
        const driver = $('npcap');
        driver.textContent = event.code === 0 ? 'Npcap 已安装' :
          event.code === 3010 ? '重启系统后可使用 Npcap' :
          event.code === 2 ? '已取消 · 重新安装 Npcap' : '安装未完成 · 重试 Npcap';
        driver.disabled = event.code === 0 || event.code === 3010;
        break;
      }
      case 'error': failed(event.message); break;
      case 'notice':
        document.body.classList.remove('leaving');
        syncOutline(false);
        busy = false;
        $('close').disabled = false;
        notify(event.message);
        break;
    }
  };

  function completeRoot() {
    const dir = clean($('path').value);
    if (config.systemRoots?.some(root => clean(root).toLowerCase() === dir.toLowerCase())) {
      setPath(dir + '\\DigWriter');
    }
  }

  $('path').oninput = () => { notify(''); refreshAccess(); };
  $('reset-dir').onclick = () => setPath(config.installedPath || config.personalDir);
  const pathTitle = $('path-title').textContent;
  function reviewReset(show) {
    $('path-title').textContent = show ? '确认清除用户配置？' : pathTitle;
    $('location').hidden = show;
    $('reset-review').hidden = !show;
    if (show) {
      $('reset-accept').textContent = preview ? '预览安装（不清除）' :
        (needsConsent ? '确认清除并授权安装' : '确认清除并安装');
      $('reset-cancel').focus();
    }
  }
  $('reset-cancel').onclick = () => {
    reviewReset(false);
    $('reset-prefs').checked = false;
    $('reset-prefs').focus();
  };
  $('reset-accept').onclick = () => {
    if (busy || current !== 0 || $('reset-review').hidden) return;
    reviewReset(false);
    submit(true);
  };
  $('location').onsubmit = event => {
    event.preventDefault();
    if (!busy && current === 0 && !$('location').hidden) submit(false);
  };
  function submit(confirmed) {
    completeRoot();
    const path = clean($('path').value);
    if (!/^[a-z]:\\[^<>:"|?*\x00-\x1f]+$/i.test(path) ||
        path.slice(3).split('\\').some(part => !part || /[. ]$/.test(part))) {
      $('path').focus();
      notify('请填写完整的本地安装目录，例如 D:\\DigWriter');
      return;
    }
    notify('');
    $('path').value = path;
    refreshAccess();
    if ($('access').dataset.mode === 'move') {
      $('reset-dir').focus();
      notify('请恢复原目录重装。更换位置前请先卸载现有版本。');
      return;
    }
    const reset = $('reset-prefs').checked;
    if (reset && !confirmed) return reviewReset(true);
    busy = true;
    if (preview) {
      $('close').disabled = true;
      startProgress();
      previewInstall(path);
    } else {
      setPending(true);
      send('install', {path, desktop: $('desktop').checked, ...(reset ? {resetPrefs: true} : {})});
    }
  }

  $('browse').onclick = () => {
    if (host) send('browse', {path: $('path').value});
    else {
      $('path').select();
      notify('预览中可直接编辑路径，安装程序会打开系统文件夹选择器。');
    }
  };
  $('uninstall').onclick = () => send('uninstall');
  $('npcap').onclick = () => {
    if (busy || current !== 2) return;
    if (preview) {
      $('npcap').textContent = '预览模式 · 不会安装驱动';
      return;
    }
    $('npcap').disabled = true;
    $('npcap').textContent = '请在 Npcap 向导中确认安装';
    send('npcap');
  };
  $('minimize').onclick = () => send('minimize');
  $('close').onclick = () => { if (!busy) send('close'); };
  async function finish(action) {
    if (busy || current !== 2) return;
    busy = true;
    if (host && !(preview && action === 'launch')) {
      $('close').disabled = true;
      if (!reduced.matches) syncOutline(true);
      document.body.classList.add('leaving');
      if (!reduced.matches) await delay(520);
      send(action);
    } else {
      await moveTo(0);
      busy = false;
    }
  }
  $('finish').onclick = () => finish('close');
  $('launch').onclick = () => finish('launch');
  header.onmousedown = e => {
    if (e.button === 0 && !e.target.closest('button')) send('drag');
  };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !busy) ($('reset-review').hidden ? $('close') : $('reset-cancel')).click();
  });
  document.addEventListener('contextmenu', e => {
    if (e.target !== $('path')) e.preventDefault();
  });

  // Two strands of fine lines wrap around one another. The canvas backing
  // stores are resized only on layout changes, never during a card rotation.
  const waves = $('waves').getContext('2d');
  const signal = $('signal').getContext('2d');
  const stars = Array.from({length: 65}, (_, i) => [
    (i * .61803) % 1, (i * .3827 + Math.sin(i) * .3 + 1) % 1, .4 + (i % 7) * .11
  ]);
  let ribbon, pen, width, height, track, lastTime, lastWave = -Infinity;
  function resize(ctx) {
    const {clientWidth: w, clientHeight: h} = ctx.canvas;
    const scale = Math.min(devicePixelRatio, 2);
    ctx.canvas.width = Math.round(w * scale);
    ctx.canvas.height = Math.round(h * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    return w;
  }
  function layout() {
    width = resize(waves);
    height = $('waves').clientHeight;
    track = resize(signal);
    ribbon = waves.createLinearGradient(0, 0, width, 0);
    ribbon.addColorStop(0, '#61f5db');
    ribbon.addColorStop(.28, '#17acba');
    ribbon.addColorStop(.63, '#468dd9');
    ribbon.addColorStop(1, '#81bbff');
    pen = signal.createLinearGradient(0, 0, track, 0);
    pen.addColorStop(0, '#3facdd');
    pen.addColorStop(.52, '#51e1c1');
    pen.addColorStop(1, '#a1ffdc');
    drawWaves(0);
    syncOutline();
  }
  function drawWaves(time) {
    waves.clearRect(0, 0, width, height);
    waves.fillStyle = '#beedea';
    for (const [x, y, r] of stars) {
      waves.globalAlpha = .35 + .23 * Math.sin(x * 85 + time * 3);
      waves.beginPath();
      waves.arc(x * width, y * height + Math.cos(x * 22 + time) * 7, r, 0, 2 * Math.PI);
      waves.fill();
    }
    waves.strokeStyle = ribbon;
    const amp = height * .49;
    for (let i = 0; i < 54; i++) {
      const f = i / 53;
      waves.globalAlpha = .035 + .4 * (1 - f) ** 3;
      waves.lineWidth = i === 0 ? 1.4 : .75;
      waves.beginPath();
      for (let px = 0; px <= width + 3; px += 3) {
        const x = px / width;
        const y = .51 + .13 * Math.sin(x * 7.7 - 2.5 + f * 2.4 + time)
                + .095 * Math.sin(x * 13 + .8 - f * 3.1 - time * .67)
                + .18 * (f - .5) * Math.cos(x * 8 + time);
        waves.lineTo(px, height * .245 + (y - .51) * amp);
      }
      waves.stroke();
    }
  }

  // Animate only towards a measured value. A travelling crest marks the
  // boundary between installed data and the quiet unfilled part of the track.
  function paintProgress(value, time) {
    const n = Math.floor(value);
    if ($('percent').textContent !== String(n)) {
      $('percent').textContent = n;
      $('meter').setAttribute('aria-valuenow', n);
    }
    const count = Math.floor(track / 6);
    const head = value / 100 * count;
    signal.clearRect(0, 0, track, 65);
    signal.lineWidth = 3.2;
    signal.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const x = (i + .5) * track / count;
      const d = head - i;
      const wave = reduced.matches ? 0 : time / 215;
      const crest = Math.exp(-d * d / 20);
      const energy = .5 + .5 * Math.sin(i * .54 - wave) * Math.sin(i * .19 + wave / 2);
      const h = 4 + (d > 0 ? energy * 9 : 0) + crest * (10 + 4 * Math.cos(wave));
      signal.strokeStyle = d <= 0 ? '#364755' : d < 2 ? '#d3fff2' : pen;
      signal.shadowColor = '#5bffdb';
      signal.shadowBlur = d > 0 && d < 6 ? crest * 10 : 0;
      signal.beginPath();
      signal.moveTo(x, 32 - h);
      signal.lineTo(x, 32 + h);
      signal.stroke();
    }
  }
  function frame(now) {
    if (!reduced.matches && now - lastWave >= 32) {
      drawWaves(now / 7200);
      lastWave = now;
    }
    if (current === 1) {
      const factor = reduced.matches ? 1 : 1 - Math.exp(-(now - (lastTime || now)) / 95);
      shown += (target - shown) * factor;
      if (target - shown < .06) shown = target;
      paintProgress(shown, now);
    }
    lastTime = now;
    requestAnimationFrame(frame);
  }
  window.addEventListener('resize', layout);
  layout();
  requestAnimationFrame(frame);
  $('controls').hidden = !host;
  $('preview').hidden = !!host;
  if (host) send('ready');
  else configure({version: document.body.dataset.version, path: 'C:\\Users\\User\\AppData\\Local\\DigWriter', desktop: true});
})();
