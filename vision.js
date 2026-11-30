/*
 * Kamera Koşusu — hareket algılama (yapay zekâ / harici kütüphane yok).
 * Görüntü yalnızca tarayıcıda işlenir; hiçbir kare sunucuya gönderilmez.
 *
 * Yöntem: arka plan çıkarma.
 *  1) Kişi kadraj dışındayken arka plan ortalaması alınır.
 *  2) Her karede arka plandan belirgin farklı pikseller "kişi" sayılır.
 *  3) Kişi piksellerinin yatay ağırlık merkezi -> şerit (sol / orta / sağ).
 *  4) Siluetin tepe noktası normal duruşa göre yükselirse zıplama, alçalırsa eğilme.
 */
(function () {
  'use strict';

  const W = 80;
  const H = 60;
  const N = W * H;

  function median(arr) {
    if (!arr.length) return null;
    const s = arr.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  class CameraTracker {
    constructor(opts = {}) {
      this.onUpdate = opts.onUpdate || function () {};
      this.threshold = opts.threshold || 70;      // |dR|+|dG|+|dB| eşiği (0-765)
      this.video = document.createElement('video');
      this.video.playsInline = true;
      this.video.muted = true;
      this.video.autoplay = true;
      this.canvas = document.createElement('canvas');
      this.canvas.width = W;
      this.canvas.height = H;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.bg = null;
      this.mask = new Uint8Array(N);
      this.colCount = new Uint16Array(W);
      this.rowCount = new Uint16Array(H);
      this.stream = null;
      this.timer = 0;
      this.running = false;
      this.lastData = null;
      this.reset();
    }

    reset() {
      this.lane = 0;
      this.pendingLane = 0;
      this.pendingCount = 0;
      this.baseTop = null;
      this.baseHeight = null;
      this.upFrames = 0;
      this.downFrames = 0;
      this.lastJumpAt = 0;
      this.ducking = false;
      this.info = { present: false, area: 0, cx: 0.5, top: 1, bottom: 0 };
    }

    get calibrated() { return !!this.bg; }

    async start() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Bu tarayıcı kamerayı desteklemiyor.');
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play().catch(() => {});
      this.running = true;
      clearInterval(this.timer);
      this.timer = setInterval(() => this.step(), 50);   // ~20 kare/sn
    }

    stop() {
      this.running = false;
      clearInterval(this.timer);
      this.timer = 0;
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.video.srcObject = null;
    }

    setSensitivity(value) {
      // 1 (az hassas) .. 10 (çok hassas) -> eşik 120 .. 30
      const v = Math.max(1, Math.min(10, Number(value) || 5));
      this.threshold = Math.round(130 - v * 10);
    }

    grab() {
      if (!this.video.videoWidth) return null;
      const c = this.ctx;
      c.save();
      c.translate(W, 0);
      c.scale(-1, 1);     // ayna: öğrenci sola gidince görüntüde de sola gider
      c.drawImage(this.video, 0, 0, W, H);
      c.restore();
      this.lastData = c.getImageData(0, 0, W, H).data;
      return this.lastData;
    }

    async captureBackground(ms = 1500) {
      const sum = new Float32Array(N * 3);
      let frames = 0;
      const end = performance.now() + ms;
      while (performance.now() < end) {
        const d = this.grab();
        if (d) {
          for (let i = 0, j = 0; i < N; i++, j += 4) {
            sum[i * 3] += d[j];
            sum[i * 3 + 1] += d[j + 1];
            sum[i * 3 + 2] += d[j + 2];
          }
          frames++;
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      if (!frames) throw new Error('Kameradan görüntü alınamadı.');
      for (let k = 0; k < sum.length; k++) sum[k] /= frames;
      this.bg = sum;
      this.baseTop = null;
      this.baseHeight = null;
      return frames;
    }

    /** Öğrenci ortada dik dururken normal siluet tepesi ve yüksekliği. */
    async measureStance(ms = 1500) {
      const tops = [];
      const heights = [];
      const end = performance.now() + ms;
      while (performance.now() < end) {
        const info = this.info;
        if (info.present) {
          tops.push(info.top);
          heights.push(info.bottom - info.top);
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      if (tops.length < 5) return false;
      this.baseTop = median(tops);
      this.baseHeight = Math.max(0.2, median(heights));
      return true;
    }

    analyze(d) {
      const bg = this.bg;
      const thr = this.threshold;
      const mask = this.mask;
      const col = this.colCount;
      const row = this.rowCount;
      col.fill(0);
      row.fill(0);
      let area = 0;
      for (let y = 0, i = 0; y < H; y++) {
        for (let x = 0; x < W; x++, i++) {
          const j = i * 4;
          const k = i * 3;
          const diff = Math.abs(d[j] - bg[k]) + Math.abs(d[j + 1] - bg[k + 1]) + Math.abs(d[j + 2] - bg[k + 2]);
          if (diff > thr) {
            mask[i] = 1;
            col[x]++;
            row[y]++;
            area++;
          } else {
            mask[i] = 0;
          }
        }
      }
      // Gürültü: çok az kişi pikseli olan sütun/satırlar sayılmaz.
      let sx = 0;
      let sw = 0;
      for (let x = 0; x < W; x++) {
        if (col[x] >= 3) { sx += (x + 0.5) * col[x]; sw += col[x]; }
      }
      let top = 1;
      let bottom = 0;
      for (let y = 0; y < H; y++) { if (row[y] >= 3) { top = y / H; break; } }
      for (let y = H - 1; y >= 0; y--) { if (row[y] >= 3) { bottom = (y + 1) / H; break; } }
      const present = sw > N * 0.02 && bottom > top;
      return { present, area: area / N, cx: sw ? sx / sw / W : 0.5, top, bottom };
    }

    adaptBackground(d) {
      // Kişi olmayan pikseller arka plana çok yavaş karışır: ışık değişimini emer, kişiyi emmez.
      const a = 0.01;
      const bg = this.bg;
      const mask = this.mask;
      for (let i = 0; i < N; i++) {
        if (mask[i]) continue;
        const j = i * 4;
        const k = i * 3;
        bg[k] += (d[j] - bg[k]) * a;
        bg[k + 1] += (d[j + 1] - bg[k + 1]) * a;
        bg[k + 2] += (d[j + 2] - bg[k + 2]) * a;
      }
    }

    laneFrom(cx) {
      // Gecikme payı: şerit sınırında titreme olmasın.
      const cur = this.lane;
      if (cur === -1) return cx > 0.40 ? (cx > 0.68 ? 1 : 0) : -1;
      if (cur === 1) return cx < 0.60 ? (cx < 0.32 ? -1 : 0) : 1;
      return cx < 0.32 ? -1 : cx > 0.68 ? 1 : 0;
    }

    step() {
      if (!this.running) return;
      const d = this.grab();
      if (!d || !this.bg) { this.onUpdate({ ready: false }); return; }
      const info = this.analyze(d);
      this.info = info;
      this.adaptBackground(d);

      let jump = false;
      if (info.present) {
        const want = this.laneFrom(info.cx);
        if (want !== this.lane) {
          if (want === this.pendingLane) this.pendingCount++;
          else { this.pendingLane = want; this.pendingCount = 1; }
          if (this.pendingCount >= 3) { this.lane = want; this.pendingCount = 0; }
        } else {
          this.pendingCount = 0;
        }

        if (this.baseTop !== null) {
          const rel = (this.baseTop - info.top) / this.baseHeight;   // + yukarı, - aşağı
          this.upFrames = rel > 0.08 ? this.upFrames + 1 : 0;
          this.downFrames = rel < -0.18 ? this.downFrames + 1 : 0;
          const now = performance.now();
          if (this.upFrames >= 2 && now - this.lastJumpAt > 700) {
            jump = true;
            this.lastJumpAt = now;
          }
          this.ducking = this.downFrames >= 2;
        }
      } else {
        this.upFrames = 0;
        this.downFrames = 0;
        this.ducking = false;
      }

      this.onUpdate({
        ready: true,
        present: info.present,
        lane: this.lane,
        jump,
        duck: this.ducking,
        cx: info.cx,
        top: info.top,
        area: info.area,
      });
    }

    /** Küçük aynalı önizleme: kişi maskesi, şerit sınırları ve algılanan konum. */
    drawPreview(target) {
      if (!target) return;
      const c = target.getContext('2d');
      const tw = target.width;
      const th = target.height;
      c.save();
      c.translate(tw, 0);
      c.scale(-1, 1);
      if (this.video.videoWidth) c.drawImage(this.video, 0, 0, tw, th);
      else { c.fillStyle = '#0f172a'; c.fillRect(0, 0, tw, th); }
      c.restore();
      if (this.bg) {
        const cw = tw / W;
        const ch = th / H;
        c.fillStyle = 'rgba(34,211,238,0.45)';
        for (let y = 0, i = 0; y < H; y++) {
          for (let x = 0; x < W; x++, i++) {
            if (this.mask[i]) c.fillRect(x * cw, y * ch, cw + 0.5, ch + 0.5);
          }
        }
      }
      c.strokeStyle = 'rgba(255,255,255,0.7)';
      c.setLineDash([5, 5]);
      c.lineWidth = 1.5;
      [0.34, 0.66].forEach((f) => { c.beginPath(); c.moveTo(f * tw, 0); c.lineTo(f * tw, th); c.stroke(); });
      c.setLineDash([]);
      const zone = this.lane;
      c.fillStyle = 'rgba(250,204,21,0.18)';
      c.fillRect((zone + 1) * tw / 3, 0, tw / 3, th);
      if (this.info.present) {
        c.fillStyle = '#facc15';
        c.beginPath();
        c.arc(this.info.cx * tw, this.info.top * th + 6, 5, 0, Math.PI * 2);
        c.fill();
      }
      if (this.baseTop !== null) {
        c.strokeStyle = 'rgba(244,114,182,0.85)';
        c.beginPath();
        c.moveTo(0, this.baseTop * th);
        c.lineTo(tw, this.baseTop * th);
        c.stroke();
      }
    }
  }

  window.CameraTracker = CameraTracker;
})();
