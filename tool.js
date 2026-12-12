/* 이상음 진단기. 소리는 이 브라우저 안에서만 처리한다. 등록한 정상 소리의 특징만 이 기기의 IndexedDB에 저장한다. */
(function () {
  const $ = id => document.getElementById(id);
  const MIN = 8, GOOD = 20, MAX = 300;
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
  const P = {}; DEVICES.forEach(d => P[d.k] = { files: [], g: 0, det: null, dirty: true, log: [] });
  let cur = DEVICES[0].k, seeds = 1;
  const cd = () => DEVICES.find(d => d.k === cur), cp = () => P[cur];
  const nextTick = () => new Promise(r => setTimeout(r, 0));
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  /* ---- 저장 (IndexedDB) ---- */
  let db = null;
  function openDB() { return new Promise(res => { try { const r = indexedDB.open("anomaly-sound", 1); r.onupgradeneeded = () => r.result.createObjectStore("p"); r.onsuccess = () => { db = r.result; res(); }; r.onerror = () => res(); } catch (e) { res(); } }); }
  function save(k) { if (!db) return; try { const f = P[k].files.map(x => ({ name: x.name, g: x.g, segs: x.segs.map(s => s.f) })); db.transaction("p", "readwrite").objectStore("p").put({ files: f, g: P[k].g }, k); } catch (e) {} }
  function load() { return Promise.all(DEVICES.map(d => new Promise(res => { if (!db) return res(); const q = db.transaction("p").objectStore("p").get(d.k); q.onsuccess = () => { const v = q.result; if (v) { P[d.k].g = v.g; P[d.k].files = v.files.map(f => ({ name: f.name, g: f.g, segs: f.segs.map(x => ({ f: x, g: f.g })) })); } res(); }; q.onerror = () => res(); }))); }

  /* ---- 오디오 ---- */
  async function decode(buf) {
    const ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: Dsp.SR }); const a = await ac.decodeAudioData(buf); await ac.close();
    const y = new Float32Array(a.length); for (let c = 0; c < a.numberOfChannels; c++) { const d = a.getChannelData(c); for (let i = 0; i < y.length; i++) y[i] += d[i] / a.numberOfChannels; } return y;
  }
  function recorder(btn, onDone) {
    let mr = null, chunks = [], stream = null, t0 = 0, timer = null; btn.dataset.l = btn.textContent;
    btn.addEventListener("click", async () => {
      if (mr && mr.state === "recording") { mr.stop(); return; }
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
      catch (e) { setStatus("마이크를 쓸 수 없다. 브라우저 권한을 확인한다."); return; }
      chunks = []; mr = new MediaRecorder(stream); mr.ondataavailable = e => chunks.push(e.data);
      mr.onstop = async () => { stream.getTracks().forEach(t => t.stop()); clearInterval(timer); btn.classList.remove("on"); btn.textContent = btn.dataset.l;
        try { onDone(await decode(await new Blob(chunks, { type: mr.mimeType }).arrayBuffer()), "녹음"); } catch (e) { setStatus("녹음을 읽지 못했다."); } };
      mr.start(); t0 = Date.now(); btn.classList.add("on");
      timer = setInterval(() => { const s = (Date.now() - t0) / 1000; btn.textContent = "중지 " + s.toFixed(0) + "초"; if (s >= 60) mr.stop(); }, 250);
    });
  }
  const setStatus = t => { $("status").textContent = t; };

  /* ---- 등록 ---- */
  function addNormal(name, y) {
    const segs = Dsp.segments(y); if (!segs.length) { setStatus(name + ": 2초 이상이어야 한다."); return; }
    const p = cp(), g = p.g++; p.files.push({ name, g, segs: segs.map(s => ({ f: Dsp.features(s), g })) }); p.dirty = true; save(cur); render();
  }
  const nSeg = p => p.files.reduce((a, f) => a + f.segs.length, 0);
  function build() {
    const p = cp(); if (!p.dirty && p.det) return p.det;
    let all = []; p.files.forEach(f => f.segs.forEach(s => all.push(s)));
    if (all.length > MAX) { const st = all.length / MAX; all = Array.from({ length: MAX }, (_, i) => all[Math.floor(i * st)]); }
    const det = new Dsp.Detector(); all.forEach(s => det.add(s.f, s.g)); det.fit(); p.det = det; p.dirty = false; return det;
  }

  /* ---- 진단 ---- */
  function diagnose(y, label) {
    const det = build(), segs = Dsp.segments(y); if (!segs.length) { setStatus("2초 이상이어야 한다."); return; }
    const sc = segs.map(s => det.score(Dsp.features(s))), srt = sc.slice().sort((a, b) => a - b), med = srt[Math.floor(srt.length / 2)], bad = med > 1;
    const vt = $("vt"); vt.textContent = bad ? "이상 의심" : "정상 범위"; vt.className = "vt " + (bad ? "bad" : "good"); $("vs").textContent = med.toFixed(2);
    gauge(med);
    $("segs").innerHTML = sc.map((s, i) => '<span class="seg' + (s > 1 ? " bad" : "") + '">' + i * Dsp.SEG + "초 " + s.toFixed(2) + "</span>").join("");
    $("viz").classList.add("show"); drawHist(det.normalScores(), sc); drawSpec(y.subarray(0, Math.min(y.length, 20 * Dsp.SR)));
    setStatus(label + " " + (y.length / Dsp.SR).toFixed(1) + "초, " + segs.length + "개 구간");
    const t = new Date(); cp().log.unshift({ time: t.toTimeString().slice(0, 8), label, score: med, bad }); cp().log = cp().log.slice(0, 20); renderLog();
  }
  function gauge(v) { const max = Math.max(3, Math.ceil(v)); $("gMax").textContent = max; $("gThr").style.left = (1 / max * 100) + "%"; const f = $("gFill"); f.style.width = Math.min(100, v / max * 100) + "%"; f.className = v > 1 ? "bad" : ""; }
  function fit(c) { const r = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; c.width = w * r; c.height = h * r; const g = c.getContext("2d"); g.scale(r, r); return [g, w, h]; }
  function drawHist(normal, test) {
    const [g, w, h] = fit($("hist")), top = Math.max(2.2, ...test.map(x => x * 1.15), ...normal), bins = 24, cnt = new Array(bins).fill(0);
    normal.forEach(v => cnt[Math.min(bins - 1, Math.floor(v / top * bins))]++); const mx = Math.max(...cnt, 1), pad = 20, bw = (w - 8) / bins;
    g.clearRect(0, 0, w, h); g.fillStyle = css("--accent"); g.globalAlpha = .8; cnt.forEach((c, i) => { const bh = c / mx * (h - pad - 10); g.fillRect(4 + i * bw + 1, h - pad - bh, bw - 2, bh); }); g.globalAlpha = 1;
    const X = v => 4 + v / top * (w - 8); g.strokeStyle = css("--ink"); g.setLineDash([5, 4]); g.beginPath(); g.moveTo(X(1), 6); g.lineTo(X(1), h - pad); g.stroke(); g.setLineDash([]);
    g.fillStyle = css("--muted"); g.font = "11px sans-serif"; g.fillText("임계값 1.0", Math.min(X(1) + 4, w - 62), 14);
    test.forEach(v => { g.fillStyle = v > 1 ? css("--alert") : css("--ok"); g.beginPath(); g.moveTo(X(v), h - pad + 2); g.lineTo(X(v) - 5, h - 3); g.lineTo(X(v) + 5, h - 3); g.fill(); });
  }
  function drawSpec(y) {
    const [g, w, h] = fit($("spec")), L = Dsp.logSpec(y), T = L.length; let lo = 1e9, hi = -1e9; L.forEach(r => r.forEach(v => { if (v < lo) lo = v; if (v > hi) hi = v; })); lo = Math.max(lo, hi - 70);
    const cw = Math.max(1, w / T), ch = h / 64; g.fillStyle = css("--soft"); g.fillRect(0, 0, w, h); g.fillStyle = css("--accent");
    for (let t = 0; t < T; t++) for (let b = 0; b < 64; b++) { const v = (Math.max(L[t][b * 2], L[t][b * 2 + 1]) - lo) / (hi - lo); g.globalAlpha = Math.min(1, Math.max(0, v)) ** 1.4; g.fillRect(t * cw, h - (b + 1) * ch, cw + .5, ch + .5); } g.globalAlpha = 1;
  }

  /* ---- 실시간 듣기: 마이크로 계속 듣고 1초마다 최근 5초를 판정한다 ---- */
  let LV = null;
  async function startLive() {
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (e) { setStatus("마이크를 쓸 수 없다. 브라우저 권한을 확인한다. (https 주소에서만 된다)"); return; }
    const det = build(), ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: Dsp.SR }); if (ac.state === "suspended") await ac.resume();
    const sr = ac.sampleRate, WIN = Math.round(5 * sr), ring = new Float32Array(WIN); let filled = 0;
    const src = ac.createMediaStreamSource(stream), proc = ac.createScriptProcessor(4096, 1, 1), mute = ac.createGain(); mute.gain.value = 0;
    proc.onaudioprocess = e => { const x = e.inputBuffer.getChannelData(0); ring.copyWithin(0, x.length); ring.set(x.subarray(Math.max(0, x.length - WIN)), WIN - Math.min(x.length, WIN)); filled = Math.min(WIN, filled + x.length); };
    src.connect(proc); proc.connect(mute); mute.connect(ac.destination);
    let wake = null; try { wake = await navigator.wakeLock.request("screen"); } catch (e) {}
    const hist = []; $("trace").classList.add("show");
    const tick = () => {
      if (filled < 2 * sr) { setStatus("듣는 중 " + (filled / sr).toFixed(1) + "초 (2초부터 판정)"); return; }
      let y = ring.subarray(WIN - filled), sc = det.score(Dsp.features(sr === Dsp.SR ? y : y)); hist.push(sc); if (hist.length > 60) hist.shift();
      const last = hist.slice(-3).sort((a, b) => a - b), m = last[Math.floor(last.length / 2)], bad = m > 1;
      const vt = $("vt"); vt.textContent = bad ? "이상 의심" : "정상 범위"; vt.className = "vt " + (bad ? "bad" : "good"); $("vs").textContent = m.toFixed(2); gauge(m);
      drawTrace(hist); setStatus("실시간 판정 중 · 최근 " + Math.min(5, filled / sr).toFixed(0) + "초 기준");
      if (LV && LV.bad !== bad) { LV.bad = bad; const t = new Date(); cp().log.unshift({ time: t.toTimeString().slice(0, 8), label: "실시간", score: m, bad }); cp().log = cp().log.slice(0, 20); renderLog(); }
    };
    LV = { stream, ac, proc, src, wake, timer: setInterval(tick, 1000), bad: null }; $("live").textContent = "듣기 중지"; $("live").classList.add("live-on");
  }
  function stopLive() { if (!LV) return; clearInterval(LV.timer); try { LV.proc.disconnect(); LV.src.disconnect(); } catch (e) {} LV.stream.getTracks().forEach(t => t.stop()); LV.ac.close(); if (LV.wake) LV.wake.release().catch(() => {}); LV = null; $("live").textContent = "실시간 듣기"; $("live").classList.remove("live-on"); setStatus("듣기를 멈췄다."); }
  function drawTrace(h) {
    const [g, w, ht] = fit($("trace")), top = Math.max(2, ...h) * 1.1; g.clearRect(0, 0, w, ht);
    const Y = v => ht - 6 - v / top * (ht - 12); g.strokeStyle = css("--muted"); g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, Y(1)); g.lineTo(w, Y(1)); g.stroke(); g.setLineDash([]);
    g.lineWidth = 2; g.strokeStyle = css("--accent"); g.beginPath(); h.forEach((v, i) => { const x = h.length < 2 ? w : i / (h.length - 1) * (w - 4) + 2; i ? g.lineTo(x, Y(v)) : g.moveTo(x, Y(v)); }); g.stroke();
    const v = h[h.length - 1]; g.fillStyle = v > 1 ? css("--alert") : css("--ok"); g.fillRect(w - 8, Y(v) - 4, 8, 8);
  }

  /* ---- 화면 ---- */
  function renderLog() { $("log").innerHTML = cp().log.map(l => '<li><span>' + l.time + '</span><span>' + l.label + '</span><span>' + l.score.toFixed(2) + '</span><span class="' + (l.bad ? "bad" : "good") + '">' + (l.bad ? "이상 의심" : "정상 범위") + "</span></li>").join(""); }
  function render() {
    const d = cd(), p = cp(), n = nSeg(p), ok = n >= MIN;
    $("devName").textContent = d.n; $("devTier").textContent = TIER[d.tier]; $("devTier").className = "tier " + d.tier;
    $("devMeta").textContent = "AUC " + d.auc.toFixed(3) + " · 오경보 " + d.fa + "% · 검출 " + d.tp + "%"; $("devTip").textContent = d.tip;
    $("meterFill").style.width = Math.min(100, n / GOOD * 100) + "%";
    $("regCount").textContent = n + "개 구간 · " + p.files.length + "개 파일"; $("regState").textContent = n === 0 ? "등록 필요" : n < MIN ? "최소 " + MIN + "개 필요" : n < GOOD ? "사용 가능" : "충분";
    $("regList").innerHTML = p.files.map(f => "<li>" + f.name.replace(/[<>&]/g, "") + " · " + f.segs.length + "</li>").join("");
    $("panelDiag").classList.toggle("off", !ok); ["live", "recDiag", "exNo", "exAb"].forEach(i => $(i).disabled = !ok); $("fileDiag").disabled = !ok; $("clearReg").disabled = n === 0;
    document.querySelectorAll(".dev").forEach(b => { b.setAttribute("aria-checked", String(b.dataset.k === cur)); b.classList.toggle("ready", nSeg(P[b.dataset.k]) >= MIN); b.querySelector(".ct").textContent = nSeg(P[b.dataset.k]) + "구간"; });
  }
  function select(k) {
    stopLive(); $("trace").classList.remove("show"); cur = k; $("vt").textContent = "대기"; $("vt").className = "vt idle"; $("vs").textContent = "-"; gauge(0); $("viz").classList.remove("show"); $("segs").innerHTML = ""; setStatus(""); render(); renderLog();
  }
  document.addEventListener("DOMContentLoaded", async () => {
    $("devs").innerHTML = DEVICES.map(d => '<button type="button" class="dev" role="radio" aria-checked="false" data-k="' + d.k + '"><span class="nm"><i class="dot"></i>' + d.n + '</span><span class="ct">0구간</span><span class="tg">' + d.t + " · AUC " + d.auc.toFixed(2) + "</span></button>").join("");
    $("devs").addEventListener("click", e => { const b = e.target.closest(".dev"); if (b) select(b.dataset.k); });
    await openDB(); await load(); select(cur);
    recorder($("recReg"), (y, n) => addNormal(n + " " + (cp().files.length + 1), y)); recorder($("recDiag"), (y, n) => diagnose(y, n));
    $("fileReg").addEventListener("change", async e => { for (const f of e.target.files) { try { addNormal(f.name, await decode(await f.arrayBuffer())); } catch (er) { setStatus(f.name + ": 읽을 수 없는 파일이다."); } await nextTick(); } e.target.value = ""; });
    $("fileDiag").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; try { diagnose(await decode(await f.arrayBuffer()), f.name); } catch (er) { setStatus("읽을 수 없는 파일이다."); } e.target.value = ""; });
    $("exReg").addEventListener("click", async () => { for (let i = 0; i < 8; i++) { addNormal("예시 정상 " + seeds, Dsp.synth("normal", 15, 11 * (++seeds) + 3)); await nextTick(); } });
    $("exNo").addEventListener("click", () => diagnose(Dsp.synth("normal", 10, 5000 + Math.floor(Math.random() * 50)), "예시 정상"));
    $("exAb").addEventListener("click", () => diagnose(Dsp.synth("abnormal", 10, 901 + Math.floor(Math.random() * 50)), "예시 이상"));
    $("clearReg").addEventListener("click", () => { P[cur] = { files: [], g: 0, det: null, dirty: true, log: P[cur].log }; save(cur); select(cur); });
    $("live").addEventListener("click", () => LV ? stopLive() : startLive());
    window.__tool = { P, select, diagnose, addNormal };
  });
})();
