/*
 * Kamera Koşusu — oyun motoru ve çizim (Canvas 2D, sözde 3B).
 * Bütün görseller kodla çizilir; harici resim/ses/font yoktur.
 */
(function () {
  'use strict';

  const FOC = 9;          // perspektif odak uzaklığı
  const FAR = 90;         // görünen en uzak mesafe (m)
  const JUMP_TIME = 0.78; // sn
  const LANE_COLORS = { low: '#ef4444', high: '#f97316', block: '#8b5cf6' };

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  function rr(c, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  class RunnerGame {
    constructor(canvas, hooks) {
      this.cv = canvas;
      this.c = canvas.getContext('2d');
      this.hooks = hooks || {};
      this.stars = Array.from({ length: 110 }, () => ({ x: Math.random(), y: Math.random() * 0.62, r: rand(0.4, 1.6), tw: rand(0, 6) }));
      this.city = this.makeCity();
      this.particles = [];
      this.t = 0;
      this.resize();
      window.addEventListener('resize', () => this.resize());
      this.setLevel(1);
      this.reset();
    }

    resize() {
      const r = this.cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.cv.width = Math.max(320, Math.round(r.width * dpr));
      this.cv.height = Math.max(240, Math.round(r.height * dpr));
      this.W = this.cv.width;
      this.H = this.cv.height;
      this.horizon = this.H * 0.36;
      this.ground = this.H * 0.985;
      this.laneW = Math.min(this.W * 0.25, this.H * 0.5);
    }

    makeCity() {
      const list = [];
      let x = -0.1;
      while (x < 1.3) {
        const w = rand(0.02, 0.06);
        list.push({ x, w, h: rand(0.04, 0.2), seed: Math.random() });
        x += w + rand(0.002, 0.01);
      }
      return list;
    }

    setLevel(n) {
      this.level = n;
      this.target = 250 + 100 * (n - 1);
      this.baseSpeed = Math.min(13 + n * 0.7, 32);
    }

    reset() {
      this.distance = 0;
      this.coins = 0;
      this.lives = 3;
      this.objs = [];
      this.spawnZ = 38;
      this.playerLane = 0;
      this.playerX = 0;
      this.jumpStart = -1;
      this.duckUntil = 0;
      this.invUntil = 0;
      this.shake = 0;
      this.paused = false;
      this.state = 'ready';
      this.roadOffset = 0;
      this.speed = this.baseSpeed;
      this.particles = [];
      this.hits = 0;
    }

    start() { this.state = 'run'; }

    setLane(l) {
      if (this.state !== 'run') return;
      const lane = Math.max(-1, Math.min(1, Math.round(l)));
      if (lane !== this.playerLane) {
        this.playerLane = lane;
        if (this.hooks.onLane) this.hooks.onLane(lane);
      }
    }
    move(d) { this.setLane(this.playerLane + d); }

    jump() {
      if (this.state !== 'run' || this.paused || this.jumpStart >= 0) return;
      this.jumpStart = this.t;
      this.duckUntil = 0;
      if (this.hooks.onJump) this.hooks.onJump();
    }

    duck(ms) {
      if (this.state !== 'run' || this.paused) return;
      this.duckUntil = Math.max(this.duckUntil, this.t + (ms || 650) / 1000);
    }

    jumpH() {
      if (this.jumpStart < 0) return 0;
      const p = (this.t - this.jumpStart) / JUMP_TIME;
      if (p >= 1) { this.jumpStart = -1; return 0; }
      return Math.sin(Math.PI * p) * 1.7;
    }

    ducking() { return this.t < this.duckUntil && this.jumpStart < 0; }
    progress() { return Math.min(1, this.distance / this.target); }

    spawnRow(z) {
      const lvl = this.level;
      const lanes = shuffle([-1, 0, 1]);
      const twoBlocked = Math.random() < Math.min(0.12 + lvl * 0.04, 0.55);
      const blocked = lanes.slice(0, twoBlocked ? 2 : 1);
      const free = lanes.slice(twoBlocked ? 2 : 1);
      const pool = lvl <= 2 ? ['low', 'block', 'block'] : lvl <= 4 ? ['low', 'block', 'high'] : ['low', 'high', 'block', 'block'];
      blocked.forEach((lane) => this.objs.push({ kind: pick(pool), lane, z, done: false }));
      if (Math.random() < 0.8) {
        const lane = pick(free);
        for (let i = 0; i < 5; i++) this.objs.push({ kind: 'coin', lane, z: z - 11 + i * 2.4, done: false });
      }
    }

    hit() {
      if (this.t < this.invUntil) return;
      this.lives--;
      this.hits++;
      this.invUntil = this.t + 1.5;
      this.shake = 0.45;
      if (this.hooks.onHit) this.hooks.onHit(this.lives);
      if (this.lives <= 0) {
        this.state = 'fail';
        if (this.hooks.onFail) this.hooks.onFail(this.stats());
      }
    }

    stats() {
      return { level: this.level, distance: Math.round(this.distance), target: this.target, coins: this.coins, lives: Math.max(0, this.lives), hits: this.hits };
    }

    burst(x, y, color, n, spread) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = rand(0.3, 1) * spread;
        this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - spread * 0.4, life: rand(0.5, 1.1), max: 1, color, size: rand(2, 5) * (this.H / 700) });
      }
    }

    confetti() {
      const colors = ['#22d3ee', '#f472b6', '#facc15', '#a3e635', '#a78bfa'];
      for (let i = 0; i < 140; i++) {
        this.particles.push({ x: rand(0, this.W), y: rand(-this.H * 0.3, 0), vx: rand(-60, 60), vy: rand(80, 260), life: rand(1.5, 3), max: 3, color: pick(colors), size: rand(4, 9) * (this.H / 700), rot: rand(0, 6) });
      }
    }

    update(dt) {
      this.t += dt;
      this.updateParticles(dt);
      if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
      if (this.state !== 'run' || this.paused) return;

      this.speed = this.baseSpeed * (1 + 0.22 * this.progress());
      const dz = this.speed * dt;
      this.distance += dz;
      this.roadOffset = (this.roadOffset + dz) % 8;
      for (const o of this.objs) o.z -= dz;

      this.spawnZ -= dz;
      while (this.spawnZ < FAR) {
        if (this.distance + this.spawnZ < this.target - 6) this.spawnRow(this.spawnZ);
        this.spawnZ += Math.max(15, Math.min(30, this.speed * 1.35));   // tepki süresine yetecek boşluk
      }

      this.playerX += (this.playerLane - this.playerX) * Math.min(1, dt * 12);
      const jh = this.jumpH();
      for (const o of this.objs) {
        if (o.done) continue;
        if (o.z < -0.9) { o.done = true; continue; }
        if (o.z > 0.9 || Math.abs(this.playerX - o.lane) > 0.45) continue;
        o.done = true;
        if (o.kind === 'coin') {
          this.coins++;
          const p = this.screenPlayer();
          this.burst(p.x, p.y - p.u * 1.2, '#facc15', 10, this.H * 0.25);
          if (this.hooks.onCoin) this.hooks.onCoin(this.coins);
        } else if (o.kind === 'low') {
          if (jh > 0.75) this.hooks.onDodge && this.hooks.onDodge();
          else this.hit();
        } else if (o.kind === 'high') {
          if (this.ducking()) this.hooks.onDodge && this.hooks.onDodge();
          else this.hit();
        } else {
          this.hit();
        }
        if (this.state !== 'run') return;
      }
      this.objs = this.objs.filter((o) => o.z > -6);

      if (this.distance >= this.target) {
        this.state = 'win';
        this.confetti();
        if (this.hooks.onWin) this.hooks.onWin(this.stats());
      }
    }

    updateParticles(dt) {
      for (const p of this.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += this.H * 0.6 * dt * (p.rot !== undefined ? 0.15 : 1);
        p.life -= dt;
        if (p.rot !== undefined) p.rot += dt * 6;
      }
      this.particles = this.particles.filter((p) => p.life > 0);
    }

    // ---- izdüşüm ----
    tAt(z) { return FOC / (Math.max(z, -FOC * 0.6) + FOC); }
    gy(z) { return this.horizon + (this.ground - this.horizon) * this.tAt(z); }
    sx(lane, z) { return this.W / 2 + lane * this.laneW * this.tAt(z); }
    unit(z) { return this.laneW * 0.45 * this.tAt(z); }
    screenPlayer() { return { x: this.sx(this.playerX, 0.4), y: this.gy(0.4), u: this.unit(0.4) }; }

    draw() {
      const c = this.c;
      const { W, H } = this;
      c.save();
      if (this.shake > 0) c.translate(rand(-1, 1) * this.shake * 22, rand(-1, 1) * this.shake * 14);
      this.drawSky();
      this.drawRoad();
      const list = this.objs.filter((o) => !o.done || o.kind !== 'coin').filter((o) => o.z > -2 && o.z < FAR).sort((a, b) => b.z - a.z);
      const finishZ = this.target - this.distance;
      let finishDrawn = false;
      for (const o of list) {
        if (!finishDrawn && finishZ > o.z && finishZ < FAR) { this.drawFinish(finishZ); finishDrawn = true; }
        if (o.z > 0.4) this.drawObj(o);
      }
      if (!finishDrawn && finishZ > 0.4 && finishZ < FAR) this.drawFinish(finishZ);
      this.drawPlayer();
      for (const o of list) if (o.z <= 0.4) this.drawObj(o);
      this.drawParticles();
      c.restore();
      if (this.paused && this.state === 'run') {
        c.fillStyle = 'rgba(2,6,23,0.45)';
        c.fillRect(0, 0, W, H);
      }
    }

    drawSky() {
      const c = this.c;
      const { W, H } = this;
      const g = c.createLinearGradient(0, 0, 0, this.horizon);
      g.addColorStop(0, '#050a1f');
      g.addColorStop(0.6, '#1e1b4b');
      g.addColorStop(1, '#4c1d95');
      c.fillStyle = g;
      c.fillRect(0, 0, W, this.horizon + 2);
      for (const s of this.stars) {
        c.globalAlpha = 0.5 + 0.5 * Math.sin(this.t * 2 + s.tw);
        c.fillStyle = '#fff';
        c.fillRect(s.x * W, s.y * this.horizon, s.r * (H / 700), s.r * (H / 700));
      }
      c.globalAlpha = 1;
      // ay
      c.fillStyle = '#e0e7ff';
      c.shadowColor = '#a5b4fc';
      c.shadowBlur = 30;
      c.beginPath();
      c.arc(W * 0.8, this.horizon * 0.32, H * 0.045, 0, Math.PI * 2);
      c.fill();
      c.shadowBlur = 0;
      // şehir silueti (yavaş paralaks)
      const shift = (this.distance * 0.0006) % 1;
      for (const b of this.city) {
        let x = ((b.x - shift) % 1.3 + 1.3) % 1.3 - 0.1;
        const bx = x * W;
        const bw = b.w * W;
        const bh = b.h * H;
        c.fillStyle = '#1a1240';
        c.fillRect(bx, this.horizon - bh, bw, bh);
        c.fillStyle = 'rgba(250,204,21,0.55)';
        const cols = Math.max(1, Math.floor(bw / (H * 0.012)));
        const rows = Math.max(1, Math.floor(bh / (H * 0.02)));
        for (let i = 0; i < cols; i++) {
          for (let j = 0; j < rows; j++) {
            if (((i * 7 + j * 13 + Math.floor(b.seed * 100)) % 5) === 0) c.fillRect(bx + (i + 0.3) * (bw / cols), this.horizon - bh + (j + 0.4) * (bh / rows), H * 0.004, H * 0.006);
          }
        }
      }
      const glow = c.createLinearGradient(0, this.horizon - H * 0.05, 0, this.horizon);
      glow.addColorStop(0, 'rgba(236,72,153,0)');
      glow.addColorStop(1, 'rgba(236,72,153,0.45)');
      c.fillStyle = glow;
      c.fillRect(0, this.horizon - H * 0.05, W, H * 0.05);
    }

    drawRoad() {
      const c = this.c;
      const { W, H } = this;
      c.fillStyle = '#0b1020';
      c.fillRect(0, this.horizon, W, H - this.horizon);
      const tf = this.tAt(FAR);
      const yf = this.gy(FAR);
      const half = 1.6;
      c.beginPath();
      c.moveTo(W / 2 - half * this.laneW * tf, yf);
      c.lineTo(W / 2 + half * this.laneW * tf, yf);
      c.lineTo(W / 2 + half * this.laneW * this.tAt(-3), this.gy(-3));
      c.lineTo(W / 2 - half * this.laneW * this.tAt(-3), this.gy(-3));
      c.closePath();
      const rg = c.createLinearGradient(0, yf, 0, H);
      rg.addColorStop(0, '#111827');
      rg.addColorStop(1, '#1f2937');
      c.fillStyle = rg;
      c.fill();
      // neon kenarlar
      [[-half, '#22d3ee'], [half, '#f472b6']].forEach(([side, col]) => {
        c.strokeStyle = col;
        c.lineWidth = Math.max(2, H * 0.006);
        c.shadowColor = col;
        c.shadowBlur = 14;
        c.beginPath();
        c.moveTo(this.sx(side, FAR), yf);
        c.lineTo(this.sx(side, -3), this.gy(-3));
        c.stroke();
      });
      c.shadowBlur = 0;
      // şerit çizgileri (akan)
      c.fillStyle = 'rgba(255,255,255,0.6)';
      for (let z = -this.roadOffset + 0.5; z < FAR; z += 8) {
        const z2 = z + 3.5;
        [-0.5, 0.5].forEach((lx) => {
          const w1 = Math.max(1, this.laneW * 0.025 * this.tAt(z));
          const w2 = Math.max(1, this.laneW * 0.025 * this.tAt(z2));
          c.beginPath();
          c.moveTo(this.sx(lx, z) - w1, this.gy(z));
          c.lineTo(this.sx(lx, z) + w1, this.gy(z));
          c.lineTo(this.sx(lx, z2) + w2, this.gy(z2));
          c.lineTo(this.sx(lx, z2) - w2, this.gy(z2));
          c.closePath();
          c.fill();
        });
      }
      // yan neon direkler
      for (let z = -((this.distance) % 12) + 1; z < FAR; z += 12) {
        [-2.05, 2.05].forEach((side, i) => {
          const x = this.sx(side, z);
          const y = this.gy(z);
          const h = this.unit(z) * 3.2;
          c.fillStyle = i ? '#f472b6' : '#22d3ee';
          c.globalAlpha = Math.max(0.2, 1 - z / FAR);
          c.fillRect(x - Math.max(1, h * 0.03), y - h, Math.max(2, h * 0.06), h);
          c.beginPath();
          c.arc(x, y - h, Math.max(2, h * 0.07), 0, Math.PI * 2);
          c.fill();
        });
      }
      c.globalAlpha = 1;
    }

    drawFinish(z) {
      const c = this.c;
      const y = this.gy(z);
      const y2 = this.gy(z + 1.2);
      const l = this.sx(-1.6, z);
      const r = this.sx(1.6, z);
      const n = 12;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < 2; j++) {
          c.fillStyle = (i + j) % 2 ? '#f8fafc' : '#0f172a';
          const x1 = l + (r - l) * (i / n);
          const x2 = l + (r - l) * ((i + 1) / n);
          const yy = j ? (y + y2) / 2 : y2;
          c.fillRect(x1, yy, x2 - x1 + 1, Math.abs(y - y2) / 2 + 1);
        }
      }
    }

    drawObj(o) {
      const c = this.c;
      const t = this.tAt(o.z);
      const x = this.sx(o.lane, o.z);
      const y = this.gy(o.z);
      const u = this.unit(o.z);
      const w = this.laneW * t * 0.84;
      c.globalAlpha = Math.max(0.15, Math.min(1, 1.15 - o.z / FAR));
      if (o.kind === 'coin') {
        const r = u * 0.32;
        const cy = y - u * 0.85 - Math.sin(this.t * 5 + o.z) * u * 0.08;
        const sxs = Math.abs(Math.cos(this.t * 3 + o.z * 0.3));
        c.save();
        c.translate(x, cy);
        c.scale(Math.max(0.25, sxs), 1);
        c.fillStyle = '#facc15';
        c.shadowColor = '#fde047';
        c.shadowBlur = 12;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.fill();
        c.shadowBlur = 0;
        c.fillStyle = '#78350f';
        c.font = `900 ${Math.max(6, r * 0.9)}px ui-monospace,Consolas,monospace`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('</>', 0, 1);
        c.restore();
      } else if (o.kind === 'low') {
        const h = u * 0.95;
        c.fillStyle = '#7f1d1d';
        c.fillRect(x - w / 2, y - h, w, h);
        c.save();
        rr(c, x - w / 2, y - h, w, h * 0.62, h * 0.08);
        c.clip();
        c.fillStyle = LANE_COLORS.low;
        c.fillRect(x - w / 2, y - h, w, h * 0.62);
        c.fillStyle = 'rgba(255,255,255,0.85)';
        const step = Math.max(6, w / 6);
        for (let s = -h; s < w + h; s += step) {
          c.beginPath();
          c.moveTo(x - w / 2 + s, y - h);
          c.lineTo(x - w / 2 + s + step * 0.5, y - h);
          c.lineTo(x - w / 2 + s + step * 0.5 - h * 0.62, y - h * 0.38);
          c.lineTo(x - w / 2 + s - h * 0.62, y - h * 0.38);
          c.fill();
        }
        c.restore();
        if (w > 50) this.label('HATA', x, y - h * 0.15, w * 0.16, '#fecaca');
      } else if (o.kind === 'high') {
        const top = y - u * 2.45;
        const barY = y - u * 2.45;
        const barH = u * 1.05;
        c.fillStyle = '#9a3412';
        c.fillRect(x - w / 2, top, w * 0.07, u * 2.45);
        c.fillRect(x + w / 2 - w * 0.07, top, w * 0.07, u * 2.45);
        c.fillStyle = LANE_COLORS.high;
        c.shadowColor = '#fb923c';
        c.shadowBlur = 14;
        rr(c, x - w / 2, barY, w, barH, barH * 0.15);
        c.fill();
        c.shadowBlur = 0;
        if (w > 50) this.label('FIREWALL', x, barY + barH * 0.55, w * 0.11, '#431407');
        c.fillStyle = Math.sin(this.t * 8) > 0 ? '#fef08a' : '#f59e0b';
        [-0.3, 0, 0.3].forEach((f) => { c.beginPath(); c.arc(x + f * w, barY + barH, Math.max(2, u * 0.07), 0, Math.PI * 2); c.fill(); });
      } else {
        const h = u * 3.1;
        const bw = this.laneW * t * 0.9;
        const g = c.createLinearGradient(0, y - h, 0, y);
        g.addColorStop(0, '#6d28d9');
        g.addColorStop(1, '#2e1065');
        c.fillStyle = g;
        rr(c, x - bw / 2, y - h, bw, h, bw * 0.06);
        c.fill();
        c.strokeStyle = '#c4b5fd';
        c.lineWidth = Math.max(1, u * 0.05);
        c.shadowColor = '#a78bfa';
        c.shadowBlur = 16;
        c.stroke();
        c.shadowBlur = 0;
        if (bw > 30) {
          c.fillStyle = 'rgba(196,181,253,0.55)';
          c.font = `700 ${Math.max(6, bw * 0.13)}px ui-monospace,Consolas,monospace`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          ['1010', '0110', '1101', '0011'].forEach((row, i) => c.fillText(row, x, y - h + h * (0.2 + i * 0.2)));
        }
      }
      c.globalAlpha = 1;
    }

    label(text, x, y, size, color) {
      const c = this.c;
      c.fillStyle = color;
      c.font = `900 ${Math.max(7, size)}px system-ui,sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(text, x, y);
    }

    drawPlayer() {
      const c = this.c;
      const { x, y, u } = this.screenPlayer();
      const jh = this.jumpH();
      const duck = this.ducking();
      const blink = this.t < this.invUntil && Math.floor(this.t * 12) % 2 === 0;
      const foot = y - jh * u;
      // gölge
      c.fillStyle = 'rgba(0,0,0,0.45)';
      c.beginPath();
      c.ellipse(x, y, u * 0.55 * (1 - jh * 0.15), u * 0.12, 0, 0, Math.PI * 2);
      c.fill();
      if (blink) return;
      const run = this.state === 'run' && !this.paused && jh === 0 ? Math.sin(this.t * 16) : 0;
      const squash = duck ? 0.62 : 1;
      const bodyH = u * 0.78 * squash;
      const bodyW = u * 0.82;
      const legH = duck ? u * 0.16 : u * 0.34;
      // bacaklar
      c.fillStyle = '#334155';
      rr(c, x - bodyW * 0.34 - u * 0.06, foot - legH + run * u * 0.06, u * 0.2, legH, u * 0.06);
      c.fill();
      rr(c, x + bodyW * 0.34 - u * 0.14, foot - legH - run * u * 0.06, u * 0.2, legH, u * 0.06);
      c.fill();
      // gövde
      const by = foot - legH - bodyH;
      const g = c.createLinearGradient(0, by, 0, by + bodyH);
      g.addColorStop(0, '#5eead4');
      g.addColorStop(1, '#0d9488');
      c.fillStyle = g;
      rr(c, x - bodyW / 2, by, bodyW, bodyH, u * 0.16);
      c.fill();
      c.fillStyle = '#134e4a';
      c.font = `900 ${Math.max(7, u * 0.22)}px ui-monospace,Consolas,monospace`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('</>', x, by + bodyH * 0.55);
      // kollar
      c.strokeStyle = '#0f766e';
      c.lineWidth = Math.max(2, u * 0.11);
      c.lineCap = 'round';
      const armUp = jh > 0 ? -u * 0.35 : 0;
      c.beginPath();
      c.moveTo(x - bodyW / 2, by + bodyH * 0.3);
      c.lineTo(x - bodyW / 2 - u * 0.2, by + bodyH * 0.65 - run * u * 0.12 + armUp);
      c.moveTo(x + bodyW / 2, by + bodyH * 0.3);
      c.lineTo(x + bodyW / 2 + u * 0.2, by + bodyH * 0.65 + run * u * 0.12 + armUp);
      c.stroke();
      // kafa (ekran)
      const hw = u * 0.92;
      const hh = u * 0.56 * (duck ? 0.85 : 1);
      const hy = by - hh - u * 0.04;
      c.fillStyle = '#e2e8f0';
      rr(c, x - hw / 2, hy, hw, hh, u * 0.14);
      c.fill();
      c.fillStyle = '#0f172a';
      rr(c, x - hw / 2 + u * 0.07, hy + u * 0.07, hw - u * 0.14, hh - u * 0.14, u * 0.1);
      c.fill();
      const eyeOpen = Math.sin(this.t * 1.7) > -0.97;
      c.fillStyle = this.t < this.invUntil ? '#f87171' : '#22d3ee';
      c.shadowColor = c.fillStyle;
      c.shadowBlur = 10;
      [-0.18, 0.18].forEach((f) => {
        c.beginPath();
        c.ellipse(x + f * u, hy + hh * 0.5, u * 0.07, eyeOpen ? u * 0.1 : u * 0.015, 0, 0, Math.PI * 2);
        c.fill();
      });
      c.shadowBlur = 0;
      // anten
      c.strokeStyle = '#94a3b8';
      c.lineWidth = Math.max(1.5, u * 0.04);
      c.beginPath();
      c.moveTo(x, hy);
      c.lineTo(x, hy - u * 0.22);
      c.stroke();
      c.fillStyle = Math.sin(this.t * 6) > 0 ? '#f472b6' : '#facc15';
      c.beginPath();
      c.arc(x, hy - u * 0.25, u * 0.07, 0, Math.PI * 2);
      c.fill();
    }

    drawParticles() {
      const c = this.c;
      for (const p of this.particles) {
        c.globalAlpha = Math.max(0, Math.min(1, p.life / (p.max * 0.6)));
        c.fillStyle = p.color;
        if (p.rot !== undefined) {
          c.save();
          c.translate(p.x, p.y);
          c.rotate(p.rot);
          c.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
          c.restore();
        } else {
          c.beginPath();
          c.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          c.fill();
        }
      }
      c.globalAlpha = 1;
    }
  }

  window.RunnerGame = RunnerGame;
})();
