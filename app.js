/* 데모 화면. 소리는 이 브라우저 안에서만 처리하고 어디로도 보내지 않는다. */
(function () {
  const $ = id => document.getElementById(id);
  const MIN_SEG = 8, GOOD_SEG = 20, MAX_SEG = 300;
  const DEVICES = [
    { k: "toothbrush", n: "전동칫솔", t: "가전", auc: 0.986, fa: 5, tp: 95, tier: "hi", tip: "칫솔을 켠 채 마이크에서 5cm 앞에 고정한다. 브러시 모드는 하나만 쓴다." },
    { k: "hairdryer", n: "헤어드라이어", t: "가전", auc: 0.806, fa: 5, tp: 23, tier: "mid", tip: "바람 세기와 온도를 고정하고 30cm 거리에서 녹음한다. 바람이 마이크에 직접 닿지 않게 한다." },
    { k: "vacuum", n: "청소기", t: "가전", auc: 0.767, fa: 4, tp: 49, tier: "mid", tip: "흡입 세기 하나로, 바닥에서 돌리는 소리를 1m 거리에서 녹음한다." },
    { k: "washer", n: "세탁기", t: "가전", auc: 0.712, fa: 14, tp: 20, tier: "lo", tip: "세탁, 헹굼, 탈수는 소리가 달라서 한 단계만 등록하고 같은 단계를 진단한다." },
    { k: "dryer", n: "건조기", t: "가전", auc: 0.549, fa: 11, tp: 21, tier: "lo", tip: "AUC가 무작위 수준이다. 같은 코스, 같은 시점의 소리끼리만 비교한다." },
    { k: "fan", n: "선풍기", t: "가전", auc: 0.755, fa: 36, tp: 87, tier: "lo", tip: "바람 세기 하나를 고정한다. 평가 데이터의 출처가 달라 점수 해석에 주의한다." },
    { k: "aircon", n: "에어컨", t: "가전", auc: 0.816, fa: 36, tp: 66, tier: "lo", tip: "실내기 옆 1m, 같은 모드로 녹음한다. 평가 데이터의 출처가 달라 점수 해석에 주의한다." },
    { k: "fridge", n: "냉장고", t: "가전", auc: 0.887, fa: 49, tp: 98, tier: "lo", tip: "컴프레서가 도는 구간을 녹음한다. 평가 데이터의 출처가 달라 점수 해석에 주의한다." },
    { k: "ind_fan", n: "산업용 팬", t: "산업용", auc: 0.773, fa: 5, tp: 12, tier: "mid", tip: "기계에서 일정한 거리를 두고 같은 부하로 녹음한다." },
    { k: "ind_bearing", n: "산업용 베어링", t: "산업용", auc: 0.772, fa: 5, tp: 27, tier: "mid", tip: "회전수와 부하를 고정하고 센서 위치를 바꾸지 않는다." }
  ];
  const TIER = { hi: "신뢰 높음", mid: "보통", lo: "해석 주의" };
  const profiles = {}; let cur = DEVICES[0].k;
  DEVICES.forEach(d => profiles[d.k] = { det: null, dirty: true, files: [], g: 0 });
  let normalSeeds = 1;
  const state = new Proxy({}, { get: (_, p) => p === "normalSeeds" ? normalSeeds : profiles[cur][p], set: (_, p, v) => { if (p === "normalSeeds") normalSeeds = v; else profiles[cur][p] = v; return true; } });
  const ctxAudio = () => new (window.AudioContext || window.webkitAudioContext)({ sampleRate: Dsp.SR });

  async function decode(arrayBuf) {
    const ac = ctxAudio(); const buf = await ac.decodeAudioData(arrayBuf); await ac.close();
    const ch = buf.numberOfChannels, n = buf.length, y = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) y[i] += d[i] / ch; }
    return y;
  }
  const nextTick = () => new Promise(r => setTimeout(r, 0));

  /* ---- 등록 ---- */
  function addNormal(name, y) {
    const segs = Dsp.segments(y); if (!segs.length) { $("regStatus").textContent = name + ": 2초 이상이어야 한다."; return; }
    const g = state.g++; state.files.push({ name, segs: segs.map(s => ({ f: Dsp.features(s), g })), g });
    state.dirty = true; refreshReg();
  }
  function totalSeg() { return state.files.reduce((a, f) => a + f.segs.length, 0); }
  function refreshReg() {
    const n = totalSeg();
    $("regStatus").textContent = n === 0 ? "등록된 정상 소리가 없다." : "등록 " + state.files.length + "개 파일, " + n + "개 구간 (" + Dsp.SEG + "초 단위). " + (n < MIN_SEG ? "최소 " + MIN_SEG + "개 구간이 필요하다." : n < GOOD_SEG ? "판정은 되지만 " + GOOD_SEG + "개 이상이면 임계값이 안정된다." : "충분하다.");
    $("regList").innerHTML = state.files.map(f => "<li>" + f.name.replace(/[<>&]/g, "") + " · " + f.segs.length + "</li>").join("");
    const ok = n >= MIN_SEG; $("step2").classList.toggle("off", !ok);
    ["btnMic2", "btnExAb", "btnExNo", "file2lab"].forEach(i => { const e = $(i); if (e.tagName === "BUTTON") e.disabled = !ok; });
    $("file2").disabled = !ok; $("btnClear").disabled = n === 0;
  }
  function build() {
    if (!state.dirty && state.det) return state.det;
    let all = []; state.files.forEach(f => f.segs.forEach(s => all.push(s)));
    if (all.length > MAX_SEG) { const step = all.length / MAX_SEG; all = Array.from({ length: MAX_SEG }, (_, i) => all[Math.floor(i * step)]); }
    const det = new Dsp.Detector(); all.forEach(s => det.add(s.f, s.g)); det.fit(); state.det = det; state.dirty = false; return det;
  }

  /* ---- 녹음 ---- */
  function recorder(btn, status, onDone) {
    let mr = null, chunks = [], stream = null, t0 = 0, timer = null;
    async function start() {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
      catch (e) { status.textContent = "마이크를 쓸 수 없다. 브라우저 권한을 확인한다."; return; }
      chunks = []; mr = new MediaRecorder(stream); mr.ondataavailable = e => chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach(t => t.stop()); clearInterval(timer); btn.classList.remove("on"); btn.textContent = btn.dataset.label;
        const blob = new Blob(chunks, { type: mr.mimeType }); try { onDone(await decode(await blob.arrayBuffer()), "녹음"); } catch (e) { status.textContent = "녹음을 읽지 못했다."; }
      };
      mr.start(); t0 = Date.now(); btn.classList.add("on");
      timer = setInterval(() => { const s = (Date.now() - t0) / 1000; btn.textContent = "녹음 중 " + s.toFixed(0) + "초 (누르면 끝)"; if (s >= 60) mr.stop(); }, 250);
    }
    btn.dataset.label = btn.textContent;
    btn.addEventListener("click", () => { if (mr && mr.state === "recording") mr.stop(); else start(); });
  }

  /* ---- 진단 ---- */
  function diagnose(y, label) {
    const det = build(), segs = Dsp.segments(y);
    if (!segs.length) { $("diagStatus").textContent = "2초 이상이어야 한다."; return; }
    const sc = segs.map(s => det.score(Dsp.features(s))), sorted = sc.slice().sort((a, b) => a - b), med = sorted[Math.floor(sorted.length / 2)];
    const bad = med > 1; $("result").classList.add("show");
    const v = $("verdict"); v.textContent = bad ? "이상 의심" : "정상 범위"; v.className = "v " + (bad ? "bad" : "good");
    $("scoreNum").textContent = "점수 " + med.toFixed(2); $("scoreHelp").textContent = "1.00이 임계값. 등록한 정상 소리의 95%는 이 아래에 있다.";
    $("segs").innerHTML = sc.map((s, i) => '<span class="seg' + (s > 1 ? " bad" : "") + '">' + (i * Dsp.SEG) + "초 " + s.toFixed(2) + "</span>").join("");
    drawHist(det.normalScores(), sc); drawSpec(y.subarray(0, Math.min(y.length, 20 * Dsp.SR)));
    $("diagStatus").textContent = label + " " + (y.length / Dsp.SR).toFixed(1) + "초, " + segs.length + "개 구간 판정.";
    $("result").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function fit(c) { const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; c.width = w * dpr; c.height = h * dpr; const g = c.getContext("2d"); g.scale(dpr, dpr); return [g, w, h]; }
  function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function drawHist(normal, test) {
    const [g, w, h] = fit($("hist")), top = Math.max(2.2, ...test.map(x => x * 1.15), ...normal), bins = 24, cnt = new Array(bins).fill(0);
    normal.forEach(v => cnt[Math.min(bins - 1, Math.floor(v / top * bins))]++); const mx = Math.max(...cnt, 1), pad = 22, bw = (w - 8) / bins;
    g.clearRect(0, 0, w, h); g.fillStyle = css("--accent"); g.globalAlpha = .75;
    cnt.forEach((c, i) => { const bh = c / mx * (h - pad - 10); g.fillRect(4 + i * bw + 1, h - pad - bh, bw - 2, bh); }); g.globalAlpha = 1;
    const X = v => 4 + v / top * (w - 8); g.strokeStyle = css("--ink"); g.setLineDash([5, 4]); g.beginPath(); g.moveTo(X(1), 6); g.lineTo(X(1), h - pad); g.stroke(); g.setLineDash([]);
    g.fillStyle = css("--muted"); g.font = "11px sans-serif"; g.fillText("임계값 1.0", Math.min(X(1) + 4, w - 62), 14);
    test.forEach(v => { g.fillStyle = v > 1 ? css("--alert") : css("--ok"); g.beginPath(); g.moveTo(X(v), h - pad + 2); g.lineTo(X(v) - 5, h - 4); g.lineTo(X(v) + 5, h - 4); g.fill(); });
  }
  function drawSpec(y) {
    const [g, w, h] = fit($("spec2")), L = Dsp.logSpec(y), T = L.length, B = 128; let lo = 1e9, hi = -1e9;
    L.forEach(r => r.forEach(v => { if (v < lo) lo = v; if (v > hi) hi = v; })); lo = Math.max(lo, hi - 70);
    const cw = Math.max(1, w / T), ch = h / 64; g.fillStyle = css("--soft"); g.fillRect(0, 0, w, h);
    const acc = css("--accent");
    for (let t = 0; t < T; t++) for (let b = 0; b < 64; b++) {
      const v = (Math.max(L[t][b * 2], L[t][b * 2 + 1]) - lo) / (hi - lo); g.globalAlpha = Math.min(1, Math.max(0, v)) ** 1.4; g.fillStyle = acc; g.fillRect(t * cw, h - (b + 1) * ch, cw + .5, ch + .5);
    } g.globalAlpha = 1;
  }

  /* ---- 이벤트 ---- */
  async function filesToNormal(list) { for (const f of list) { try { addNormal(f.name, await decode(await f.arrayBuffer())); } catch (e) { $("regStatus").textContent = f.name + ": 읽을 수 없는 파일이다."; } await nextTick(); } }
  function selectDev(k) {
    cur = k; const d = DEVICES.find(x => x.k === k);
    document.querySelectorAll(".dev").forEach(b => b.setAttribute("aria-checked", String(b.dataset.k === k)));
    $("devInfo").innerHTML = '<div><span class="k">신뢰도</span><span class="tier ' + d.tier + '">' + TIER[d.tier] + '</span></div>' +
      '<div><span class="k">교차검증 AUC</span><span class="v">' + d.auc.toFixed(3) + '</span></div>' +
      '<div><span class="k">정상 오경보 / 이상 검출</span><span class="v">' + d.fa + '% / ' + d.tp + '%</span></div>' +
      '<div><span class="k">녹음 방법</span>' + d.tip + '</div>';
    $("regTitle").textContent = d.n + " 정상 소리 등록"; $("diagTitle").textContent = d.n + " 진단";
    $("result").classList.remove("show"); $("diagStatus").textContent = ""; refreshReg();
  }
  document.addEventListener("DOMContentLoaded", () => {
    $("devGrid").innerHTML = DEVICES.map(d => '<button type="button" class="dev" role="radio" aria-checked="false" data-k="' + d.k + '"><span class="nm">' + d.n + '</span><span class="tg">' + d.t + ' · AUC ' + d.auc.toFixed(2) + '</span></button>').join("");
    $("devGrid").addEventListener("click", e => { const b = e.target.closest(".dev"); if (b) selectDev(b.dataset.k); });
    selectDev(cur);
    recorder($("btnMic1"), $("regStatus"), (y, n) => addNormal(n + " " + (state.files.length + 1), y));
    recorder($("btnMic2"), $("diagStatus"), (y, n) => diagnose(y, n));
    $("file1").addEventListener("change", e => { filesToNormal([...e.target.files]); e.target.value = ""; });
    $("file2").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; try { diagnose(await decode(await f.arrayBuffer()), f.name); } catch (er) { $("diagStatus").textContent = "읽을 수 없는 파일이다."; } e.target.value = ""; });
    $("btnExNorm").addEventListener("click", async () => { for (let i = 0; i < 8; i++) { addNormal("예시 정상 " + (state.normalSeeds++), Dsp.synth("normal", 15, 11 * state.normalSeeds + 3)); await nextTick(); } });
    $("btnExAb").addEventListener("click", () => diagnose(Dsp.synth("abnormal", 10, 901 + Math.floor(Math.random() * 50)), "예시 이상음"));
    $("btnExNo").addEventListener("click", () => diagnose(Dsp.synth("normal", 10, 5000 + Math.floor(Math.random() * 50)), "예시 정상음"));
    $("btnClear").addEventListener("click", () => { profiles[cur] = { det: null, dirty: true, files: [], g: 0 }; $("result").classList.remove("show"); refreshReg(); });
    window.__demo = { state, build, diagnose, addNormal, selectDev, profiles };
  });
})();
