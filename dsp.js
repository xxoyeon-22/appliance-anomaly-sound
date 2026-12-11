/* 브라우저에서 돌리는 소리 특징 추출과 이상 점수. 서버로 보내는 것은 없다.
   특징: 16 kHz 모노 신호를 0.1 RMS로 맞추고, 1024 FFT / 512 hop 로그 스펙트럼을 62.5 Hz 폭 128구간으로 묶어
   구간별 평균, 표준편차, 90분위를 이어 붙인 384차원. 점수: 표준화한 뒤 등록한 정상 소리까지의 최근접 거리. */
(function (root) {
  const SR = 16000, NFFT = 1024, HOP = 512, NB = 128, SEG = 5.0, MIN_SEG = 2.0;
  const win = new Float64Array(NFFT); for (let i = 0; i < NFFT; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT);
  const rev = new Uint16Array(NFFT); for (let i = 0, b = Math.log2(NFFT); i < NFFT; i++) { let r = 0; for (let j = 0; j < b; j++) if (i & (1 << j)) r |= 1 << (b - 1 - j); rev[i] = r; }
  const cosT = new Float64Array(NFFT / 2), sinT = new Float64Array(NFFT / 2);
  for (let i = 0; i < NFFT / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / NFFT); sinT[i] = -Math.sin(2 * Math.PI * i / NFFT); }
  function fft(re, im) {
    for (let i = 0; i < NFFT; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= NFFT; size <<= 1) {
      const half = size >> 1, step = NFFT / size;
      for (let s = 0; s < NFFT; s += size) for (let k = 0; k < half; k++) {
        const wr = cosT[k * step], wi = sinT[k * step], a = s + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  function percentile(sorted, p) { const k = (sorted.length - 1) * p / 100, f = Math.floor(k), c = Math.min(f + 1, sorted.length - 1); return sorted[f] + (sorted[c] - sorted[f]) * (k - f); }
  function reflect(i, n) { while (i < 0 || i >= n) { if (i < 0) i = -i; if (i >= n) i = 2 * (n - 1) - i; } return i; }
  /* 로그 스펙트로그램 (프레임 x 128구간) */
  function logSpec(y) {
    let e = 0; for (let i = 0; i < y.length; i++) e += y[i] * y[i];
    const g = 0.1 / (Math.sqrt(e / y.length) + 1e-9), n = y.length, T = 1 + Math.floor(n / HOP), pad = NFFT / 2;
    const out = [], re = new Float64Array(NFFT), im = new Float64Array(NFFT);
    for (let t = 0; t < T; t++) {
      for (let i = 0; i < NFFT; i++) { re[i] = y[reflect(t * HOP + i - pad, n)] * g * win[i]; im[i] = 0; }
      fft(re, im);
      const row = new Float32Array(NB);
      for (let b = 0; b < NB; b++) { let s = 0; for (let k = 0; k < 4; k++) { const j = b * 4 + k; s += re[j] * re[j] + im[j] * im[j]; } row[b] = 10 * Math.log10(s / 4 + 1e-10); }
      out.push(row);
    }
    return out;
  }
  function features(y) {
    const L = logSpec(y), T = L.length, f = new Float64Array(NB * 3), col = new Float64Array(T);
    for (let b = 0; b < NB; b++) {
      let m = 0; for (let t = 0; t < T; t++) { col[t] = L[t][b]; m += col[t]; } m /= T;
      let v = 0; for (let t = 0; t < T; t++) v += (col[t] - m) * (col[t] - m);
      const s = Array.from(col).sort((a, c) => a - c);
      f[b] = m; f[NB + b] = Math.sqrt(v / T); f[2 * NB + b] = percentile(s, 90);
    }
    return f;
  }
  function segments(y) {
    const n = Math.floor(SEG * SR), out = [];
    for (let i = 0; i < y.length; i += n) { const s = y.subarray(i, Math.min(y.length, i + n)); if (s.length >= MIN_SEG * SR) out.push(s); }
    return out;
  }
  /* 정상 소리 등록과 점수 */
  class Detector {
    constructor() { this.X = []; this.G = []; }
    add(vec, group) { this.X.push(vec); this.G.push(group); }
    get n() { return this.X.length; }
    fit() {
      const n = this.X.length, d = this.X[0].length; this.mu = new Float64Array(d); this.sd = new Float64Array(d);
      for (const x of this.X) for (let j = 0; j < d; j++) this.mu[j] += x[j] / n;
      for (const x of this.X) for (let j = 0; j < d; j++) this.sd[j] += (x[j] - this.mu[j]) ** 2 / n;
      for (let j = 0; j < d; j++) this.sd[j] = Math.sqrt(this.sd[j]) + 1e-6;
      this.Z = this.X.map(x => this.z(x));
      const nfiles = new Set(this.G).size, loo = [];
      for (let i = 0; i < n; i++) {
        let best = Infinity;
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          if (nfiles >= 3 ? this.G[i] === this.G[j] : (this.G[i] === this.G[j] && Math.abs(i - j) <= 1)) continue;
          const dd = dist(this.Z[i], this.Z[j]); if (dd < best) best = dd;
        }
        if (isFinite(best)) loo.push(best);
      }
      loo.sort((a, b) => a - b); this.loo = loo;
      // 등록 구간이 적으면 95분위수가 낮게 나와 오경보가 늘어서 표본 수 보정을 곱한다(DCASE 정상 소리 시뮬레이션으로 정함)
      this.thr = percentile(loo, 95) * Math.max(1, 1 + 1.6 / Math.sqrt(loo.length) - 0.12);
      return this;
    }
    z(x) { const o = new Float64Array(x.length); for (let j = 0; j < x.length; j++) o[j] = (x[j] - this.mu[j]) / this.sd[j]; return o; }
    score(x) { const z = this.z(x); let best = Infinity; for (const r of this.Z) { const dd = dist(z, r); if (dd < best) best = dd; } return best / this.thr; }
    normalScores() { return this.loo.map(v => v / this.thr); }
  }
  function dist(a, b) { let s = 0; for (let j = 0; j < a.length; j++) { const d = a[j] - b[j]; s += d * d; } return Math.sqrt(s); }
  /* 예시 소리: 정상은 회전음 배음과 잡음, 이상은 베어링 충격음과 고주파 휘파람을 더한다 */
  function synth(kind, seconds, seed) {
    let s = seed >>> 0 || 1; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296, gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    const n = Math.floor(seconds * SR), y = new Float32Array(n), f0 = 118 + 4 * (rnd() - 0.5), ph = [0, 0, 0, 0, 0, 0];
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR, am = 1 + 0.08 * Math.sin(2 * Math.PI * 0.7 * t + seed);
      let v = 0; for (let h = 1; h <= 6; h++) { ph[h - 1] += 2 * Math.PI * f0 * h / SR; v += Math.sin(ph[h - 1]) / h; }
      lp += 0.2 * (gauss() - lp); y[i] = am * (0.5 * v + 0.25 * lp);
    }
    if (kind === "abnormal") {
      const rate = 23, w = Math.floor(0.004 * SR);
      for (let k = 0; k * SR / rate < n; k++) { const c = Math.floor(k * SR / rate + rnd() * 30); for (let j = 0; j < w * 6 && c + j < n; j++) y[c + j] += 0.9 * Math.exp(-j / w) * Math.sin(2 * Math.PI * 2600 * j / SR) * (0.6 + 0.4 * rnd()); }
      let p = 0; for (let i = 0; i < n; i++) { p += 2 * Math.PI * (3300 + 80 * Math.sin(2 * Math.PI * 0.5 * i / SR)) / SR; y[i] += 0.12 * Math.sin(p); }
    }
    return y;
  }
  root.Dsp = { SR, SEG, features, logSpec, segments, Detector, synth, percentile };
  if (typeof module !== "undefined") module.exports = root.Dsp;
})(typeof window !== "undefined" ? window : globalThis);
