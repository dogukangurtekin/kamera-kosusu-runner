/*
 * Kamera Koşusu — uygulama akışı: ekranlar, kalibrasyon, kontroller,
 * ilerleme kaydı ve platforma (ödev / XP) mesajlar.
 */
(function () {
  'use strict';

  const MAX_LEVEL = 30;
  // Ödev / yarışma ilerlemesi genel ilerlemeden ayrı tutulur (ödev aralığın başından açılsın, önceki oyunlar sayılmasın).
  const STORE = 'kamera-kosusu:v1' + (function () { try { var a = new URLSearchParams(location.search).get('assignmentId') || ''; return /^(competition-\d+|quizgame-\d+-\d+|hw-\d+|ga-\d+)$/.test(a) ? ':' + a + (window.RUNNER_USER ? ':u' + window.RUNNER_USER : '') : ''; } catch (e) { return ''; } })();
  const SOURCE = 'kamera-kosusu-runner';
  const $ = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- Bölüm aralığı (ödev) ----
  const qs = new URLSearchParams(location.search);
  const role = qs.get('role') || '';
  const assignmentId = qs.get('assignmentId') || '';
  const staff = role === 'teacher' || role === 'admin';
  let from = parseInt(qs.get('from') || qs.get('levelStart') || '0', 10);
  let to = parseInt(qs.get('to') || qs.get('levelEnd') || '0', 10);
  if (staff || !(from > 0)) from = 1;
  if (staff || !(to >= from)) to = staff || !qs.get('to') ? MAX_LEVEL : from;
  from = Math.max(1, Math.min(MAX_LEVEL, from));
  to = Math.max(from, Math.min(MAX_LEVEL, to));

  // ---- Kayıt ----
  function load() {
    try { return Object.assign({ done: {}, best: {} }, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch (e) { return { done: {}, best: {} }; }
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(store)); } catch (e) { /* gizli pencere */ } }
  const store = load();

  function post(msg) {
    try { if (window.parent && window.parent !== window) window.parent.postMessage(Object.assign({ source: SOURCE, assignmentId }, msg), '*'); } catch (e) { /* çapraz kaynak */ }
  }
  function completedIds() {
    return Object.keys(store.done).map(Number).filter((n) => n >= from && n <= to).sort((a, b) => a - b);
  }

  // ---- Ses (Web Audio ile anlık üretilir) ----
  const Sound = {
    ctx: null,
    on: true,
    tone(freq, dur, type, vol, delay) {
      if (!this.on) return;
      try {
        this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
        const t0 = this.ctx.currentTime + (delay || 0);
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = type || 'sine';
        o.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(vol || 0.12, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g).connect(this.ctx.destination);
        o.start(t0);
        o.stop(t0 + dur + 0.02);
      } catch (e) { /* ses yok */ }
    },
    coin() { this.tone(880, 0.08, 'square', 0.06); this.tone(1320, 0.12, 'square', 0.06, 0.06); },
    jump() { this.tone(420, 0.14, 'triangle', 0.1); this.tone(640, 0.1, 'triangle', 0.08, 0.05); },
    hit() { this.tone(160, 0.3, 'sawtooth', 0.16); this.tone(90, 0.35, 'square', 0.1, 0.05); },
    count() { this.tone(600, 0.12, 'sine', 0.12); },
    go() { this.tone(900, 0.25, 'sine', 0.14); },
    win() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.12, i * 0.12)); },
    lose() { [392, 330, 262].forEach((f, i) => this.tone(f, 0.22, 'sawtooth', 0.08, i * 0.15)); },
  };

  // ---- Oyun ----
  let level = from;
  let mode = 'keyboard';
  let tracker = null;
  let pausedBy = '';
  let lastSentAt = 0;

  const game = new window.RunnerGame($('game'), {
    onCoin: () => Sound.coin(),
    onJump: () => Sound.jump(),
    onHit: () => Sound.hit(),
    onWin: (s) => finishLevel(true, s),
    onFail: (s) => finishLevel(false, s),
  });

  function show(id) {
    ['menu', 'calib', 'result'].forEach((s) => $(s).classList.toggle('hidden', s !== id));
  }

  function unlocked(n) {
    if (staff) return true;
    if (n < from || n > to) return false;
    return n === from || !!store.done[n - 1] || !!store.done[n];
  }

  function renderLevels() {
    const box = $('levels');
    box.innerHTML = '';
    for (let n = from; n <= to; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lv' + (store.done[n] ? ' done' : '') + (n === level ? ' current' : '');
      b.disabled = !unlocked(n);
      const stars = store.done[n] || 0;
      b.innerHTML = `${n}${stars ? `<small>${'★'.repeat(stars)}</small>` : ''}`;
      b.title = `Bölüm ${n} · hedef ${250 + 100 * (n - 1)} m`;
      b.addEventListener('click', () => { level = n; renderLevels(); });
      box.appendChild(b);
    }
  }

  function updateHud() {
    $('hudLevel').textContent = `Bölüm ${game.level}`;
    $('hudCoins').textContent = String(game.coins);
    $('hudLives').textContent = '❤️'.repeat(Math.max(0, game.lives)) + '🖤'.repeat(Math.max(0, 3 - game.lives));
    $('hudBar').style.width = `${Math.round(game.progress() * 100)}%`;
    $('hudDist').textContent = `${Math.round(game.distance)} / ${game.target} m`;
  }

  function toast(text, ms) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.add('hidden'), ms || 3500);
  }

  async function countdown() {
    const el = $('countdown');
    el.classList.remove('hidden');
    for (const s of ['3', '2', '1', 'KOŞ!']) {
      el.textContent = s;
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
      if (s === 'KOŞ!') Sound.go(); else Sound.count();
      await wait(s === 'KOŞ!' ? 700 : 850);
    }
    el.classList.add('hidden');
  }

  async function startLevel(n) {
    level = n;
    show(null);
    game.setLevel(n);
    game.reset();
    pausedBy = '';
    $('pauseNote').classList.add('hidden');
    $('hud').classList.remove('hidden');
    $('camBox').classList.toggle('hidden', mode !== 'camera');
    updateHud();
    await countdown();
    if (game.state === 'ready') game.start();
  }

  // Yıldıza göre XP: bölümün tam XP'si (10 + altın/5 + 15) 3★'da tam, 2★'da 2/3, 1★'da 1/3 verilir.
  function starXp(base, stars) { var b = Math.max(0, Number(base) || 0), s = Math.max(0, Math.min(3, Math.round(Number(stars) || 0))); return Math.round(b * s / 3); }
  function levelEarned(n) { store.xp = store.xp || {}; return store.xp[n] != null ? Number(store.xp[n]) || 0 : (store.done[n] ? starXp(25, store.done[n]) : 0); }
  function finishLevel(win, s) {
    const stars = win ? Math.max(1, Math.min(3, s.lives)) : 0;
    let xp = 0;
    if (win) {
      // Tekrar oynayan yalnızca daha iyi sonucun farkını alır.
      const prevXp = store.done[s.level] ? levelEarned(s.level) : 0;
      const newXp = Math.max(prevXp, starXp(10 + Math.floor(s.coins / 5) + 15, stars));
      xp = newXp - prevXp;
      store.xp = store.xp || {};
      store.xp[s.level] = newXp;
      Sound.win();
      store.done[s.level] = Math.max(store.done[s.level] || 0, stars);
      store.best[s.level] = Math.max(store.best[s.level] || 0, s.coins);
      save();
      const ids = completedIds();
      post({ type: 'LEVEL_COMPLETED', levelId: String(s.level), levelNo: s.level, levelStart: from, levelEnd: to, currentLevelIndex: s.level - 1, progressPercent: Math.round((ids.length / (to - from + 1)) * 100), xp, completedLevelIds: ids });
      post({ type: 'GAME_UPDATE', levelStart: from, levelEnd: to, currentLevelIndex: s.level - 1, completedLevelIds: ids, xpEarned: xp });
      let all = true;
      for (let n = from; n <= to; n++) if (!store.done[n]) all = false;
      if (s.level >= to && all) { let total = 0; for (let n = from; n <= to; n++) total += levelEarned(n); post({ type: 'ASSIGNMENT_RANGE_COMPLETED', levelStart: from, levelEnd: to, xp: total, currentLevelIndex: s.level - 1 }); }
    } else {
      Sound.lose();
    }
    setTimeout(() => {
      $('resIcon').textContent = win ? '🏆' : '💥';
      $('resTitle').textContent = win ? `Bölüm ${s.level} tamamlandı!` : 'Kalpler bitti!';
      $('resStars').innerHTML = [1, 2, 3].map((i) => `<span class="${i <= stars ? '' : 'off'}">★</span>`).join('');
      $('resDist').textContent = `${s.distance} / ${s.target} m`;
      $('resCoins').textContent = String(s.coins);
      $('resXp').textContent = String(xp);
      const next = s.level + 1;
      $('btnNext').disabled = !(win && next <= to);
      $('btnNext').classList.toggle('hidden', !(win && next <= to));
      $('hud').classList.add('hidden');
      renderLevels();
      show('result');
    }, win ? 1300 : 900);
  }

  // ---- Kamera ----
  let calibAbort = false;
  function onTrack(u) {
    if (!u.ready) return;
    const lanes = { '-1': 'sol', 0: 'orta', 1: 'sağ' };
    $('camStatus').textContent = u.present ? `🟢 Seni görüyorum · ${lanes[u.lane]}${u.duck ? ' · eğil' : ''}` : '🔴 Seni göremiyorum';
    if (mode !== 'camera' || game.state !== 'run') return;
    if (!u.present) {
      if (!game.paused) { game.paused = true; pausedBy = 'camera'; $('pauseNote').classList.remove('hidden'); }
      return;
    }
    if (game.paused && pausedBy === 'camera') { game.paused = false; pausedBy = ''; $('pauseNote').classList.add('hidden'); }
    game.setLane(u.lane);
    if (u.jump) game.jump();
    if (u.duck) game.duck(300);
  }

  function setStep(n, txt) {
    ['step1', 'step2', 'step3'].forEach((id, i) => {
      const el = $(id);
      el.classList.toggle('on', i === n - 1);
      el.classList.toggle('ok', i < n - 1);
    });
    if (txt) $('calibText').textContent = txt;
  }

  async function calibrate() {
    calibAbort = false;
    show('calib');
    setStep(0, 'Kamera izni isteniyor… Tarayıcının sorusuna "İzin ver" de.');
    if (!tracker) tracker = new window.CameraTracker({ onUpdate: onTrack });
    tracker.setSensitivity($('optSens').value);
    try {
      if (!tracker.running) await tracker.start();
    } catch (e) {
      show('menu');
      toast(`Kamera açılamadı (${e && e.name === 'NotAllowedError' ? 'izin verilmedi' : (e && e.message) || 'bilinmeyen hata'}). Klavyeyle oynayabilirsin.`, 6000);
      return false;
    }
    tracker.reset();
    for (const s of [3, 2, 1]) {
      if (calibAbort) return false;
      setStep(1, `Kameranın görüş alanından çık! ${s}`);
      await wait(1000);
    }
    setStep(1, 'Arka plan kaydediliyor… kadraja girme');
    await tracker.captureBackground(1500);
    if (calibAbort) return false;
    setStep(2, 'Şimdi kameranın ortasına gel ve dik dur');
    let seen = 0;
    const deadline = performance.now() + 20000;
    while (seen < 8) {
      if (calibAbort) return false;
      if (performance.now() > deadline) {
        setStep(1, 'Seni göremedim. Tekrar deneyelim…');
        await wait(1500);
        return calibrate();
      }
      seen = tracker.info.present ? seen + 1 : 0;
      await wait(100);
    }
    setStep(2, 'Ölçülüyor… kıpırdamadan dik dur');
    const ok = await tracker.measureStance(1500);
    if (!ok) { setStep(2, 'Ölçemedim, tekrar ortada dur…'); await wait(1200); return calibrate(); }
    setStep(3, 'Hazırsın! Sola–sağa geç, zıpla, çömel.');
    $('step3').classList.add('ok');
    await wait(1300);
    return !calibAbort;
  }

  async function playWithCamera() {
    mode = 'camera';
    const ready = tracker && tracker.calibrated && tracker.running && tracker.baseTop !== null ? true : await calibrate();
    if (ready) startLevel(level);
  }

  // ---- Olaylar ----
  $('btnCamera').addEventListener('click', () => playWithCamera());
  $('btnKeyboard').addEventListener('click', () => {
    mode = 'keyboard';
    if (tracker) { tracker.stop(); tracker = null; }
    startLevel(level);
  });
  $('btnCalibCancel').addEventListener('click', () => { calibAbort = true; if (tracker) { tracker.stop(); tracker = null; } show('menu'); });
  $('btnNext').addEventListener('click', () => startLevel(Math.min(to, level + 1)));
  $('btnRetry').addEventListener('click', () => startLevel(level));
  $('btnMenu').addEventListener('click', () => { renderLevels(); show('menu'); });
  $('btnRecal').addEventListener('click', async () => { mode = 'camera'; if (tracker) tracker.bg = null; if (await calibrate()) show('menu'); });
  $('btnPause').addEventListener('click', () => togglePause());
  $('optSens').addEventListener('input', (e) => {
    $('optSensVal').textContent = e.target.value;
    if (tracker) tracker.setSensitivity(e.target.value);
  });
  $('optSound').addEventListener('change', (e) => { Sound.on = e.target.checked; });

  function togglePause() {
    if (game.state !== 'run') return;
    if (game.paused && pausedBy === 'user') { game.paused = false; pausedBy = ''; toast('Devam!', 900); }
    else if (!game.paused) { game.paused = true; pausedBy = 'user'; toast('Duraklatıldı — devam için P veya ⏸', 2500); }
  }

  window.addEventListener('keydown', (e) => {
    const k = e.key;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(k)) e.preventDefault();
    if (k === 'p' || k === 'P' || k === 'Escape') { togglePause(); return; }
    if (game.state !== 'run' || game.paused) return;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') game.move(-1);
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') game.move(1);
    else if (k === 'ArrowUp' || k === 'w' || k === 'W' || k === ' ') game.jump();
    else if (k === 'ArrowDown' || k === 's' || k === 'S') game.duck(650);
  });

  // Dokunmatik: kaydırma
  let touch = null;
  $('game').addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; touch = { x: t.clientX, y: t.clientY }; }, { passive: true });
  $('game').addEventListener('touchend', (e) => {
    if (!touch || game.state !== 'run') return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    touch = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 30) return;
    if (Math.abs(dx) > Math.abs(dy)) game.move(dx > 0 ? 1 : -1);
    else if (dy < 0) game.jump();
    else game.duck(650);
  }, { passive: true });

  // Platformdan gelen kayıtlı ilerleme
  window.addEventListener('message', (ev) => {
    const d = ev && ev.data;
    if (!d || typeof d !== 'object' || d.type !== 'SET_ASSIGNMENT_PROGRESS') return;
    const ids = d.completedLevelIds || d.completedSectionIds || [];
    ids.forEach((n) => { n = Number(n); if (n >= 1 && n <= MAX_LEVEL && !store.done[n]) store.done[n] = 1; });
    save();
    renderLevels();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && game.state === 'run' && !game.paused) { game.paused = true; pausedBy = 'user'; }
  });
  window.addEventListener('pagehide', () => { if (tracker) tracker.stop(); });

  // ---- Ana döngü ----
  let last = performance.now();
  let frame = 0;
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.update(dt);
    game.draw();
    if (game.state === 'run') {
      updateHud();
      if (now - lastSentAt > 5000) {
        lastSentAt = now;
        post({ type: 'GAME_UPDATE', levelStart: from, levelEnd: to, currentLevelIndex: game.level - 1, completedLevelIds: completedIds(), xpEarned: 0 });
      }
    }
    if (tracker && (frame++ % 2 === 0)) {
      if (!$('calib').classList.contains('hidden')) tracker.drawPreview($('calibPreview'));
      else if (!$('camBox').classList.contains('hidden')) tracker.drawPreview($('camPreview'));
    }
    requestAnimationFrame(loop);
  }

  // İlk açılış: sıradaki tamamlanmamış bölüm seçili gelsin.
  for (let n = from; n <= to; n++) { if (!store.done[n] && unlocked(n)) { level = n; break; } }
  renderLevels();
  requestAnimationFrame(loop);
})();
