/* 촬영 라인 (#/shoot/line) — SPEC 4.2-2: 「이 날짜·시각에 해·달이 대상 뒤에 오려면 어디에 서야 하나?」
 * 대상(지도 탭 · 구조물 목록 · 좌표) + 높이 → 해·달, 날짜, 시각 막대(재생) → 대상에서 해·달 반대 방향 띠(원반 지름 폭)와
 * 거리 눈금, 해·달 중심이 꼭대기에 걸리는 지점(곡률·굴절·지형 표고), 크기 비율. 선 위 점 탭 → 거리·방위·고도·위상·가림 색.
 * 천문 계산이므로 SPEC 11(예보 아님)에 해당하지 않는다. 순수 계산: ../shootline-calc.js · 지도: ../map-provider.js */
import { t, lang } from "../i18n.js";
import { esc, header, toast } from "./dom.js";
import { S, sunPos, moonPos, moonPhaseName } from "../core.js";
import { dateToLocal, localToDate, addDays } from "../format.js";
import { safeStorage } from "../state.js";
import {
  lineAzimuth, bandHalfWidthM, bandPolygon, ticks, alignDistance, subjectAngularHeight, sizeRatio,
  occlusionAlong, pathSamples, projectOnLine, upRange, playSpeed, lineLengthKm, landmarkTopAsl,
} from "../shootline-calc.js";
import { pickMapProvider, svgDiagramProvider } from "../map-provider.js";

const G = globalThis;
const LC = () => G.LandmarkCore || null;
const TC = () => (G.TerrainCore && typeof G.TerrainCore.terrariumSource === "function" ? G.TerrainCore : null);
const EYE = 1.6, STEP_MIN = 5;
const fix = (v, n = 1) => (Math.round(v * 10 ** n) / 10 ** n).toFixed(n);
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
const norm360 = (x) => ((x % 360) + 360) % 360;
const km = (d) => (d < 1 ? `${Math.round(d * 1000)} m` : `${fix(d, d < 10 ? 2 : 1)} km`);
const CMP = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const cmp = (az) => t("sl.cmp." + CMP[Math.round(norm360(az) / 45) % 8]);

/* ---------- 저장 ---------- */
const st = safeStorage(typeof localStorage !== "undefined" ? localStorage : null);
const KEY = "pc:shootline:v1";
const SIL_KEY = "pc:silhouette:v1"; // 해·달 맞추기 설정 (silhouette.js 와 같은 키·모양)
const SPOTS_KEY = "pc:silhouette:spots:v1", SPOTS_MAX = 30; // 「내 촬영지」 — silhouette.js 와 공유
const readJson = (k, d) => { try { const v = JSON.parse(st.get(k) || "null"); return v ?? d; } catch { return d; } };
const loadPrefs = () => { const o = readJson(KEY, {}); return o && typeof o === "object" ? o : {}; };
const savePrefs = (P) => st.set(KEY, JSON.stringify({ lat: P.lat, lon: P.lon, id: P.id, h: P.h, body: P.body }));

/* ---------- 자료 ---------- */
let libP = null;
function loadLibrary() {
  if (!libP) {
    libP = fetch("data/landmarks.json").then((r) => { if (!r.ok) throw new Error("landmarks " + r.status); return r.json(); })
      .then((j) => { LC()?.setLibrary(j); return j; })
      .catch((e) => { libP = null; throw e; });
  }
  return libP;
}
let terrSrc = null;
const terrain = () => { const T = TC(); if (!T) return null; try { return (terrSrc ||= T.terrariumSource()); } catch { return null; } };
/** 고도 일괄 조회. 절반 넘게 비면 null (오프라인 등) */
async function elevations(pts) {
  const src = terrain(); if (!src) return null;
  try {
    const r = await src.elevations(pts.map((p) => ({ lat: p.lat, lon: p.lon, resM: 30 })));
    const ok = r.filter((v) => typeof v === "number" && isFinite(v)).length;
    return ok / Math.max(1, r.length) >= 0.5 ? r.map((v) => (typeof v === "number" && isFinite(v) ? Math.max(0, v) : null)) : null;
  } catch (e) { console.warn("terrain", e); return null; }
}

const inKorea = (lat, lon) => lat > 33 && lat < 38.9 && lon > 124.5 && lon < 131.2;
/** 시간대: 국내면 서울, 아니면 저장한 도시 중 300 km 안의 것, 없으면 기기 시간대 */
function tzFor(ctx, lat, lon) {
  if (inKorea(lat, lon)) return "Asia/Seoul";
  try {
    let best = null, bd = 300;
    for (const c of ctx.store.ordered() || []) { const d = S().distanceKm(lat, lon, c.lat, c.lon); if (d < bd && c.tz) { bd = d; best = c.tz; } }
    if (best) return best;
  } catch { /* */ }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Seoul";
}

/** 해·달 위치 (겉보기 고도) */
function bodyAt(body, ms, lat, lon, elevM = 0) {
  const d = new Date(ms), sk = S();
  if (body === "moon") {
    const m = sk?.moonPos ? sk.moonPos(d, lat, lon, elevM) : moonPos(d, lat, lon);
    return { az: m.az, alt: m.altApparent ?? m.alt, diamDeg: m.diamDeg || 0.52, illum: m.illum, phase: m.phase };
  }
  const s = sunPos(d, lat, lon);
  return { az: s.az, alt: s.altApparent ?? s.alt, diamDeg: s.diamDeg || 0.533 };
}

/* ================= 화면 ================= */
export async function renderShootLine(root, ctx) {
  root.innerHTML = header(t("shoot.line"), { backLabel: t("back") }) + `<div class="pad sil sl"><div class="spin" aria-hidden="true"></div></div>`;
  const box = root.querySelector(".sl");
  if (!S() || typeof S().destination !== "function") { box.innerHTML = `<p class="muted">${esc(t("sl.noCore"))}</p>`; return; }
  let L = [];
  try { await loadLibrary(); L = LC() ? LC().list() : []; } catch (e) { console.warn(e); } // 목록이 없어도 지도·좌표로 동작
  if (!root.isConnected) return;
  const lmName = (l) => (l ? (lang() !== "ko" ? l.name.en : l.name.ko) : "");

  /* ---- 상태 ---- */
  const sv = loadPrefs();
  const P = {
    id: L.some((l) => l.id === sv.id) ? sv.id : sv.id === "" ? "" : (L[0]?.id || ""),
    lat: num(sv.lat), lon: num(sv.lon), h: num(sv.h),
    body: sv.body === "moon" ? "moon" : "sun",
    date: null,
  };
  const lmById = (id) => (id && LC() ? LC().findLandmark(id) : null);
  function applyLandmark(id) {
    const lm = lmById(id); if (!lm) return false;
    P.id = id; P.lat = lm.lat; P.lon = lm.lon;
    const top = landmarkTopAsl(lm, LC().toMesh);
    P.h = top != null ? Math.round((top - (lm.baseM || 0)) * 10) / 10 : P.h;
    return true;
  }
  if (P.id && (P.lat == null || P.lon == null || P.h == null)) applyLandmark(P.id);
  if (P.lat == null || P.lon == null) { if (!applyLandmark(L[0]?.id)) { P.lat = 37.5512; P.lon = 126.9882; P.h = 236.7; P.id = ""; } }
  if (P.h == null) P.h = 30;
  let tz = tzFor(ctx, P.lat, P.lon);
  P.date = dateToLocal(new Date(), tz).slice(0, 10);

  // 대상 지면 고도: 구조물이면 baseM, 아니면 지형(있으면) → 없으면 0
  let ground = { m: 0, src: "none" };
  const setGroundFromLandmark = () => { const lm = lmById(P.id); if (lm) { ground = { m: lm.baseM || 0, src: "landmark" }; return true; } return false; };
  if (!setGroundFromLandmark()) ground = { m: 0, src: "none" };

  let day = null;          // {t0, samples, range}
  let tMs = null;
  let M = null;            // 현재 선 계산 결과
  let lineTerr = null;     // {key, az, lenKm, d:[], e:[]}
  let terrState = TC() ? "idle" : "none"; // none | idle | loading | ok | fail
  let pick = null;         // {alongKm} 선 위에서 고른 점
  let mapMode = "point";   // subject | point (대상이 이미 있으므로 선 위 점부터)
  let map = null, mapKind = "";
  let playing = false, raf = 0;

  /* ---- 골격 ---- */
  box.innerHTML = `
    <section class="card sl-subj" aria-labelledby="sl-subj-h">
      <h3 class="card-h" id="sl-subj-h">${esc(t("sl.subject"))}</h3>
      <label class="fld"><span>${esc(t("sl.landmark"))}</span>
        <select id="sl-lm"><option value="">${esc(t("sl.custom"))}</option>${L.map((l) => `<option value="${esc(l.id)}"${l.id === P.id ? " selected" : ""}>${esc(lmName(l))}</option>`).join("")}</select></label>
      <div class="sil-row3">
        <label class="fld"><span>${esc(t("sil.lat"))}</span><input id="sl-lat" type="number" inputmode="decimal" step="0.0001" min="-90" max="90" value="${P.lat}"></label>
        <label class="fld"><span>${esc(t("sil.lon"))}</span><input id="sl-lon" type="number" inputmode="decimal" step="0.0001" min="-180" max="180" value="${P.lon}"></label>
        <label class="fld"><span>${esc(t("sl.height"))}</span><input id="sl-h" type="number" inputmode="decimal" step="0.1" min="0" max="1000" value="${P.h}"></label>
      </div>
      <p class="muted tiny sl-ground"></p>
    </section>
    <section class="card sl-ctl">
      <div class="sil-row2">
        <div class="fld"><span id="sl-body-l">${esc(t("sil.body"))}</span>
          <div class="seg" role="group" aria-labelledby="sl-body-l">
            <button type="button" data-body="sun" aria-pressed="${P.body === "sun"}" class="${P.body === "sun" ? "on" : ""}">☀︎ ${esc(t("sil.sun"))}</button>
            <button type="button" data-body="moon" aria-pressed="${P.body === "moon"}" class="${P.body === "moon" ? "on" : ""}">☾ ${esc(t("sil.moon"))}</button>
          </div></div>
        <label class="fld"><span>${esc(t("sil.date"))}</span><input id="sl-date" type="date" value="${esc(P.date)}" required></label>
      </div>
      <div class="sil-time">
        <button type="button" class="icon-btn sil-play sl-play" aria-label="${esc(t("sil.play"))}"><span aria-hidden="true">▶</span></button>
        <input id="sl-t" type="range" min="0" max="1440" step="1" value="0" aria-label="${esc(t("sil.timeA11y"))}">
        <output class="sil-clock sl-clock" for="sl-t">--:--</output>
        <button type="button" class="btn ghost sil-now sl-now">${esc(t("sil.now"))}</button>
      </div>
      <p class="muted tiny sl-span"></p>
    </section>
    <section class="card sl-mapcard">
      <div class="seg sl-mode" role="group" aria-label="${esc(t("sl.tapMode"))}">
        <button type="button" data-mode="subject">${esc(t("sl.modeSubject"))}</button>
        <button type="button" data-mode="point">${esc(t("sl.modePoint"))}</button>
      </div>
      <div class="sl-map" aria-label="${esc(t("sl.mapA11y"))}"><div class="sl-map-msg"><div class="spin" aria-hidden="true"></div></div></div>
      <p class="muted tiny sl-map-note"></p>
      <p class="sl-sum" aria-live="polite"></p>
      <dl class="sil-read sl-read"></dl>
    </section>
    <section class="card sl-pt" hidden aria-live="polite">
      <h3 class="card-h">${esc(t("sl.ptTitle"))}</h3>
      <dl class="sil-read sl-pt-read"></dl>
      <p class="sl-occ"></p>
      <div class="sl-pt-btns">
        <button type="button" class="btn ghost" data-act-sl="spot">${esc(t("sl.saveSpot"))}</button>
        <button type="button" class="btn ghost" data-act-sl="sil">${esc(t("sl.openSil"))}</button>
      </div>
      <p class="muted tiny sl-sil-note" hidden>${esc(t("sl.silNeedsLm"))}</p>
      <form class="sil-askspot sl-ask" hidden>
        <span>${esc(t("sil.spotAsk"))}</span>
        <label class="fld"><span>${esc(t("sil.spotName"))}</span><input id="sl-spot-name" type="text" maxlength="30" enterkeyhint="done" placeholder="${esc(t("sil.spotNamePh"))}"></label>
        <div class="sil-addspot-btns"><button type="submit" class="btn">${esc(t("sil.spotSave"))}</button><button type="button" class="btn ghost" data-act-sl="once">${esc(t("sil.spotOnce"))}</button></div>
      </form>
    </section>
    <div class="muted tiny sl-notes"></div>`;

  const $ = (s) => box.querySelector(s);
  const range = $("#sl-t"), clock = $(".sl-clock"), playBtn = $(".sl-play"), nowBtn = $(".sl-now");
  const sumEl = $(".sl-sum"), readEl = $(".sl-read"), ptCard = $(".sl-pt"), mapEl = $(".sl-map");
  const hm = (ms) => dateToLocal(new Date(ms), tz).slice(11, 16);
  const subj = () => ({ lat: P.lat, lon: P.lon });
  const topAsl = () => ground.m + P.h;

  /* ---- 하루 표본 → 시간 막대 범위 ---- */
  function buildDay() {
    const t0 = localToDate(P.date + "T00:00", tz).getTime(), t1 = localToDate(addDays(P.date, 1) + "T00:00", tz).getTime();
    const samples = [];
    for (let x = t0; x < t1; x += STEP_MIN * 60e3) { const b = bodyAt(P.body, x, P.lat, P.lon, ground.m); samples.push({ t: x, alt: b.alt }); }
    const r0 = upRange(samples, -0.8);
    // 표본 간격(5분) 만큼 앞뒤로 넓혀 뜨고 지는 순간을 포함
    const r = r0 ? [Math.max(t0, r0[0] - STEP_MIN * 60e3), Math.min(t1 - 60e3, r0[1] + STEP_MIN * 60e3)] : null;
    day = { t0, t1, samples, range: r, up: r0 }; // up = 실제로 떠 있는 첫·마지막 표본(재생 끝이 지평선 아래가 되지 않게, 12-15)
    range.disabled = !r; playBtn.disabled = !r;
    if (r) { range.min = String(Math.round((r[0] - t0) / 60e3)); range.max = String(Math.round((r[1] - t0) / 60e3)); }
    const now = Date.now(), isToday = P.date === dateToLocal(new Date(), tz).slice(0, 10);
    nowBtn.hidden = !(r && isToday && now >= r[0] && now <= r[1]);
    $(".sl-span").textContent = r ? t("sl.span." + P.body, { a: hm(r[0]), b: hm(r[1]) }) : t("sl.never." + P.body);
  }
  function initialTime() {
    if (!day.range) return null;
    const [a, b] = day.range, now = Math.floor(Date.now() / 60e3) * 60e3;
    if (tMs != null && tMs >= a && tMs <= b) return tMs;
    if (now >= a && now <= b && P.date === dateToLocal(new Date(), tz).slice(0, 10)) return now;
    // 지는 쪽 낮은 고도(3°) 무렵 — 대상 뒤로 걸리기 쉬운 때
    const mid = (a + b) / 2, s = day.samples.find((x) => x.t > mid && x.alt < 3 && x.alt > -0.8);
    return s ? s.t : Math.round(mid / 60e3) * 60e3;
  }

  /* ---- 선 계산 ---- */
  function groundAtFn(az) {
    if (!lineTerr || Math.abs(((lineTerr.az - az + 540) % 360) - 180) > 0.5 || lineTerr.key !== `${P.lat},${P.lon}`) return null;
    const { d, e } = lineTerr;
    return (x) => {
      if (x <= d[0]) return e[0];
      for (let i = 1; i < d.length; i++) if (x <= d[i]) { const a = e[i - 1], b = e[i]; if (a == null || b == null) return a ?? b; return a + (b - a) * (x - d[i - 1]) / (d[i] - d[i - 1]); }
      return null; // 받아 온 길이 밖 → 기본값
    };
  }
  function compute() {
    if (tMs == null) return { down: true };
    const sk = S();
    const b = bodyAt(P.body, tMs, P.lat, P.lon, ground.m);
    if (b.alt <= -b.diamDeg / 2) return { down: true, b };
    const az = lineAzimuth(b.az);
    // 선 위에서 해·달 고도는 거리에 따라 조금 바뀜(10 km ≈ 0.09°) → 0·10 km 두 점으로 1차 보간
    const p10 = sk.destination(P.lat, P.lon, az, 10), b10 = bodyAt(P.body, tMs, p10.lat, p10.lon, 0);
    const altAt = (dk) => b.alt + (b10.alt - b.alt) * dk / 10;
    const gfn = groundAtFn(az);
    const al = alignDistance({ topAslM: topAsl(), eyeM: EYE, bodyAlt: altAt, groundAt: gfn, groundDefault: 0, maxKm: 60, apparentAlt: sk.apparentAlt });
    const lenKm = al.status === "ok" ? lineLengthKm(al.distKm) : al.status === "tooFar" ? 20 : 2;
    let ratio = null, angH = null, halfW = null;
    if (al.status === "ok") {
      angH = subjectAngularHeight({ topAslM: topAsl(), baseAslM: ground.m, standAslM: al.groundM + EYE, distKm: al.distKm, apparentAlt: sk.apparentAlt });
      ratio = sizeRatio(b.diamDeg, angH);
      halfW = bandHalfWidthM(al.distKm, b.diamDeg);
    }
    return { b, az, altAt, gfn, al, lenKm, ratio, angH, halfW, terrUsed: !!gfn };
  }

  /* ---- 그리기 ---- */
  let fitKey = "";
  function draw({ fit = false } = {}) {
    if (!map) return;
    const sk = S();
    map.clear();
    map.drawMarker("subj", subj(), { kind: "subj", label: P.id ? lmName(lmById(P.id)) : t("sl.subjectShort") });
    if (!M || M.down) { if (fit) map.fitPoints([subj(), sk.destination(P.lat, P.lon, 0, 1), sk.destination(P.lat, P.lon, 180, 1)]); return; }
    const end = sk.destination(P.lat, P.lon, M.az, M.lenKm);
    const moon = P.body === "moon";
    map.drawBand("band", bandPolygon(subj(), M.az, M.b.diamDeg, M.lenKm, sk.destination), { kind: moon ? "band-moon" : "band" });
    map.drawPolyline("line", [subj(), end], { kind: moon ? "line-moon" : "line" });
    for (const tk of ticks(subj(), M.az, M.lenKm, sk.destination)) map.drawMarker("tk" + tk.distKm, tk, { kind: "tick", label: `${tk.distKm} km` });
    if (M.al.status === "ok") map.drawMarker("align", sk.destination(P.lat, P.lon, M.az, M.al.distKm), { kind: "align", label: `★ ${km(M.al.distKm)}` });
    if (pick) map.drawMarker("pick", sk.destination(P.lat, P.lon, M.az, Math.min(pick.alongKm, M.lenKm)), { kind: "pick" });
    const k = `${P.lat},${P.lon},${P.body},${P.date}`;
    if (fit || k !== fitKey) { fitKey = k; map.fitPoints([subj(), end, sk.destination(P.lat, P.lon, norm360(M.az + 90), M.lenKm * 0.08), sk.destination(P.lat, P.lon, norm360(M.az - 90), M.lenKm * 0.08)]); }
  }

  function readout() {
    range.value = tMs != null ? String(Math.round((tMs - day.t0) / 60e3)) : range.value;
    const tm = tMs != null ? hm(tMs) : "--:--"; clock.textContent = tm; range.setAttribute("aria-valuetext", tm);
    if (!M || M.down) {
      sumEl.textContent = day?.range ? t("sl.down." + P.body) : t("sl.never." + P.body);
      readEl.innerHTML = ""; return;
    }
    const { b, az, al } = M, B = t("sil." + P.body);
    const bs = t("sl.bs." + P.body), BS = bs.charAt(0).toUpperCase() + bs.slice(1);
    sumEl.textContent = al.status === "ok" ? t("sl.sumOk", { bs, dir: cmp(az), az: fix(az), d: km(al.distKm) })
      : t(al.status === "tooClose" ? "sl.sumClose" : "sl.sumFar", { bs, BS });
    const rows = [
      [t("sl.bodyAzAlt", { body: B }), `${fix(norm360(b.az))}° · ${fix(b.alt)}°`],
      [t("sl.lineDir"), `${fix(az)}° (${cmp(az)})`],
    ];
    if (P.body === "moon") rows.push([t("sil.phase"), `${t(moonPhaseName(b.phase))} · ${t("sil.illum", { v: Math.round(b.illum * 100) })}`]);
    if (al.status === "ok") {
      rows.push([t("sl.alignAt"), km(al.distKm)]);
      rows.push([t("sl.standGround"), M.terrUsed ? `${Math.round(al.groundM)} m` : t("sl.groundAssumed0")]);
      rows.push([t("sl.bandW"), `${Math.max(1, Math.round(M.halfW * 2))} m`]);
      rows.push([t("sil.lmHeight"), `${fix(M.angH, 2)}°`]);
      rows.push([t("sil.ratio"), M.ratio != null ? `${B} ${t("sil.ratioV", { v: M.ratio < 0.1 ? M.ratio.toFixed(3) : M.ratio.toFixed(2) })}` : "–"]);
    }
    readEl.innerHTML = rows.map(([a, v]) => `<div><dt>${esc(a)}</dt><dd>${esc(v)}</dd></div>`).join("");
  }

  function notes() {
    const n = [];
    $(".sl-ground").textContent = ground.src === "landmark" ? t("sl.groundLm", { m: Math.round(ground.m), top: Math.round(topAsl()) })
      : ground.src === "terrain" ? t("sl.groundTerr", { m: Math.round(ground.m), top: Math.round(topAsl()) })
      : t("sl.groundNone", { top: Math.round(topAsl()) });
    if (terrState === "loading") n.push(t("sl.terrLoading"));
    else if (terrState === "ok") n.push(t("sl.terrOk"));
    else n.push(t("sl.terrNone"));
    n.push(t("sl.note"));
    let html = n.map((x) => `<p>${esc(x)}</p>`).join("");
    const attr = terrState === "ok" ? terrain()?.attribution : null;
    if (attr) html += `<p class="sil-attr">${esc(typeof attr === "string" ? attr : String(attr.text || attr))}</p>`;
    $(".sl-notes").innerHTML = html;
  }

  /** 시각만 바뀔 때 (빠름) */
  function update({ fit = false } = {}) {
    try { M = compute(); } catch (e) { console.warn(e); M = null; }
    readout(); draw({ fit });
    if (pick) showPoint(false);
  }
  /** 대상·날짜·해달이 바뀔 때 */
  function refresh({ keepTime = false } = {}) {
    stop(); savePrefs(P);
    if (P.lat == null || P.lon == null || Math.abs(P.lat) > 90 || Math.abs(P.lon) > 180) { sumEl.textContent = t("sil.badPos"); return; }
    tz = tzFor(ctx, P.lat, P.lon);
    buildDay();
    if (!keepTime) tMs = null;
    tMs = initialTime();
    if (!keepTime) { pick = null; ptCard.hidden = true; }
    update({ fit: !keepTime });
    notes();
    scheduleTerrain();
  }

  /* ---- 지형: 대상 지면 + 선을 따라 표고 (재생 중에는 미룸) ---- */
  let terrTimer = 0, terrGen = 0;
  function scheduleTerrain() {
    if (!TC()) { terrState = "none"; return; }
    clearTimeout(terrTimer);
    terrTimer = setTimeout(loadLineTerrain, playing ? 1500 : 350);
  }
  async function loadLineTerrain() {
    if (playing || !root.isConnected || !M || M.down) return;
    const key = `${P.lat},${P.lon}`, az = M.az, lenKm = Math.min(60, Math.max(M.lenKm, 2));
    if (lineTerr && lineTerr.key === key && Math.abs(((lineTerr.az - az + 540) % 360) - 180) <= 0.5 && lineTerr.lenKm >= lenKm) return;
    const gen = ++terrGen, n = 100, d = [], pts = [subj()];
    for (let i = 1; i <= n; i++) { const x = lenKm * i / n; d.push(x); pts.push(S().destination(P.lat, P.lon, az, x)); }
    terrState = "loading"; notes();
    const r = await elevations(pts);
    if (gen !== terrGen || !root.isConnected) return;
    if (!r) { terrState = "fail"; notes(); return; }
    terrState = "ok";
    if (!P.id && r[0] != null) ground = { m: r[0], src: "terrain" };
    lineTerr = { key, az, lenKm, d, e: r.slice(1) };
    update(); notes();
  }

  /* ---- 선 위 점 ---- */
  let occGen = 0, occKey = "", occT = 0;
  function pointInfo() {
    const sk = S(), d = Math.max(0.05, Math.min(pick.alongKm, M.lenKm));
    const p = sk.destination(P.lat, P.lon, M.az, d);
    const g = M.gfn ? M.gfn(d) : null, gm = g ?? 0;
    const b = bodyAt(P.body, tMs, p.lat, p.lon, gm + EYE);
    const topAlt = sk.apparentAlt(topAsl() - gm - EYE, d);
    return { d, p, gm, gKnown: g != null, b, topAlt, off: b.alt - topAlt, brg: sk.bearing(p.lat, p.lon, P.lat, P.lon) };
  }
  function showPoint(force = true) {
    if (!M || M.down || !pick) { ptCard.hidden = true; return; }
    const I = pointInfo(), B = t("sil." + P.body);
    const offTxt = Math.abs(I.off) <= I.b.diamDeg / 2 ? t("sl.offOn", { body: B }) : t(I.off > 0 ? "sl.offAbove" : "sl.offBelow", { body: B, v: fix(Math.abs(I.off), 2) });
    const rows = [
      [t("sl.ptDist"), km(I.d)],
      [t("sl.ptBrg"), `${fix(I.brg)}° (${cmp(I.brg)})`],
      [t("sl.bodyAzAlt", { body: B }), `${fix(norm360(I.b.az))}° · ${fix(I.b.alt)}°`],
      [t("sl.topAlt"), `${fix(I.topAlt, 2)}°`],
      [t("sl.offset"), offTxt],
      [t("sl.standGround"), I.gKnown ? `${Math.round(I.gm)} m` : t("sl.groundAssumed0")],
      [t("sl.ptPos"), `${fix(I.p.lat, 5)}, ${fix(I.p.lon, 5)}`],
    ];
    if (P.body === "moon") rows.splice(3, 0, [t("sil.phase"), `${t(moonPhaseName(I.b.phase))} · ${t("sil.illum", { v: Math.round(I.b.illum * 100) })}`]);
    $(".sl-pt-read").innerHTML = rows.map(([a, v]) => `<div><dt>${esc(a)}</dt><dd>${esc(v)}</dd></div>`).join("");
    const silBtn = box.querySelector('[data-act-sl="sil"]');
    silBtn.disabled = !P.id; $(".sl-sil-note").hidden = !!P.id;
    ptCard.hidden = false;
    // 시선 가림은 점·방향이 바뀌었을 때만 (재생 중에는 멈춘 뒤에)
    const k = `${fix(I.p.lat, 5)},${fix(I.p.lon, 5)},${fix(topAsl())}`;
    if (force || (!playing && k !== occKey)) { occKey = k; clearTimeout(occT); occT = setTimeout(() => occlusion(I), force ? 0 : 300); }
    else if (playing && k !== occKey) $(".sl-occ").innerHTML = "";
  }
  async function occlusion(I) {
    const el = $(".sl-occ"), gen = ++occGen;
    if (!TC()) { el.innerHTML = `<span class="sl-occ-b unknown">${esc(t("sl.occNoData"))}</span>`; return; }
    el.innerHTML = `<span class="sl-occ-b unknown">${esc(t("sl.occLoading"))}</span>`;
    const sk = S(), xs = pathSamples(I.d, 48);
    const pts = [I.p, ...xs.map((x) => sk.destination(I.p.lat, I.p.lon, I.brg, x))];
    const r = await elevations(pts);
    if (gen !== occGen || !root.isConnected) return;
    if (!r) { el.innerHTML = `<span class="sl-occ-b unknown">${esc(t("sl.occNoData"))}</span>`; return; }
    const stand = (r[0] ?? I.gm) + EYE;
    const o = occlusionAlong({ standAslM: stand, topAslM: topAsl(), baseAslM: ground.m, distKm: I.d, profile: xs.map((x, i) => ({ dKm: x, elevM: r[i + 1] })), apparentAlt: sk.apparentAlt });
    if (o.state === "unknown") { el.innerHTML = `<span class="sl-occ-b unknown">${esc(t("sl.occNoData"))}</span>`; return; }
    el.innerHTML = `<span class="sl-occ-b ${o.state}">${esc(t("sl.occ." + o.state))}</span> <small class="muted">${esc(t("sl.occFrac", { v: Math.round(o.visibleFrac * 100) }))}</small>`;
  }

  /* ---- 지도 ---- */
  function setMode(m) {
    mapMode = m;
    box.querySelectorAll("[data-mode]").forEach((x) => { const on = x.dataset.mode === m; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
    $(".sl-map-note").textContent = (mapKind === "diagram" ? t("sl.diagramNote") + " " : "") + t(m === "subject" ? "sl.tapSubject" : "sl.tapPoint");
  }
  function onTap(p) {
    if (mapMode === "subject") {
      stop();
      P.id = ""; P.lat = Math.round(p.lat * 1e5) / 1e5; P.lon = Math.round(p.lon * 1e5) / 1e5;
      $("#sl-lm").value = ""; $("#sl-lat").value = P.lat; $("#sl-lon").value = P.lon;
      ground = { m: 0, src: "none" }; lineTerr = null;
      if (mapKind === "diagram") map.setView(subj());
      refresh();
      setMode("point");
      return;
    }
    if (!M || M.down) return;
    const pr = projectOnLine(subj(), M.az, p, S());
    if (pr.alongKm < 0.03) { toast(t("sl.tapOnLine")); return; }
    pick = { alongKm: Math.min(pr.alongKm, M.lenKm) };
    $(".sl-ask").hidden = true;
    draw(); showPoint();
  }
  async function initMap() {
    const opts = { lat: P.lat, lon: P.lon, zoom: 13 };
    try {
      const m = pickMapProvider(subj());
      await m.init(mapEl, opts);
      map = m; mapKind = m.name;
      mapEl.classList.add("sl-map-live");
    } catch (e) {
      console.warn("map", e);
      mapEl.innerHTML = "";
      const m = svgDiagramProvider();
      await m.init(mapEl, opts);
      map = m; mapKind = "diagram";
      mapEl.classList.add("sl-map-dg");
    }
    if (!root.isConnected) { map.destroy(); return; }
    map.onTap(onTap);
    setMode(mapMode);
    draw({ fit: true });
  }

  /* ---- 재생 (해·달 맞추기와 같은 속도) ---- */
  function stop() {
    playing = false; cancelAnimationFrame(raf);
    playBtn.innerHTML = `<span aria-hidden="true">▶</span>`; playBtn.setAttribute("aria-label", t("sil.play"));
  }
  function play() {
    if (!day?.range) return;
    // 재생은 실제로 떠 있는 구간 안에서만 — 넓힌 막대 끝(지고 난 뒤)에서 멈추면 「지평선 아래」로 끝났음(12-15 가상 시험)
    const [a, b] = day.up || day.range;
    if (tMs == null || tMs >= b) tMs = a;
    playing = true;
    playBtn.innerHTML = `<span aria-hidden="true">❚❚</span>`; playBtn.setAttribute("aria-label", t("sil.pause"));
    const speed = playSpeed(a, b);
    let acc = 0, last = 0;
    const step = (ts) => {
      if (!playing || !root.isConnected) return;
      if (last) acc += (ts - last) / 1000 * speed;
      last = ts;
      const n = Math.floor(acc);
      if (n > 0) { acc -= n; tMs = Math.min(b, tMs + n * 60e3); update(); }
      if (tMs >= b) { stop(); scheduleTerrain(); if (pick) showPoint(false); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  /* ---- 이벤트 ---- */
  const segOn = (b, k) => b.parentElement.querySelectorAll(`[data-${k}]`).forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
  $("#sl-lm").addEventListener("change", (e) => {
    const id = e.target.value;
    if (!id) { P.id = ""; refresh({ keepTime: true }); return; }
    applyLandmark(id); setGroundFromLandmark(); lineTerr = null;
    $("#sl-lat").value = P.lat; $("#sl-lon").value = P.lon; $("#sl-h").value = P.h;
    if (mapKind === "diagram") map.setView(subj());
    refresh({ keepTime: true }); draw({ fit: true });
  });
  const onPos = () => {
    const la = parseFloat($("#sl-lat").value), lo = parseFloat($("#sl-lon").value), h = parseFloat($("#sl-h").value);
    const moved = !(Math.abs(la - P.lat) < 1e-7 && Math.abs(lo - P.lon) < 1e-7);
    P.lat = isFinite(la) ? la : null; P.lon = isFinite(lo) ? lo : null;
    P.h = isFinite(h) && h >= 0 && h <= 1000 ? h : P.h;
    if (moved) { P.id = ""; $("#sl-lm").value = ""; ground = { m: 0, src: "none" }; lineTerr = null; if (map && mapKind === "diagram" && P.lat != null) map.setView(subj()); }
    refresh({ keepTime: true });
    if (moved) draw({ fit: true });
  };
  for (const id of ["#sl-lat", "#sl-lon", "#sl-h"]) $(id).addEventListener("change", onPos);
  $("#sl-date").addEventListener("change", (e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { P.date = e.target.value; refresh(); } });
  range.addEventListener("input", () => { if (!day) return; stop(); tMs = day.t0 + (+range.value) * 60e3; update(); });
  range.addEventListener("change", () => scheduleTerrain());
  box.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.body) { if (P.body !== b.dataset.body) { P.body = b.dataset.body; segOn(b, "body"); refresh(); } }
    else if (b.dataset.mode) setMode(b.dataset.mode);
    else if (b === playBtn) { if (playing) { stop(); scheduleTerrain(); if (pick) showPoint(false); } else play(); }
    else if (b === nowBtn) { stop(); const now = Math.floor(Date.now() / 60e3) * 60e3; if (day?.range && now >= day.range[0] && now <= day.range[1]) { tMs = now; update(); scheduleTerrain(); } }
    else if (b.dataset.actSl === "spot") { const f = $(".sl-ask"); f.hidden = !f.hidden; if (!f.hidden) { const i = $("#sl-spot-name"); i.value = ""; i.focus(); } }
    else if (b.dataset.actSl === "once") { $(".sl-ask").hidden = true; }
    else if (b.dataset.actSl === "sil") openSilhouette();
  });
  $(".sl-ask").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!pick || !M || M.down) return;
    const I = pointInfo();
    const lat = Math.round(I.p.lat * 1e5) / 1e5, lon = Math.round(I.p.lon * 1e5) / 1e5;
    const name = $("#sl-spot-name").value.trim().slice(0, 30) || `${fix(lat, 4)}, ${fix(lon, 4)}`;
    const old = readJson(SPOTS_KEY, []);
    const list = (Array.isArray(old) ? old : []).filter((x) => x && !(Math.abs(x.lat - lat) < 1e-4 && Math.abs(x.lon - lon) < 1e-4));
    st.set(SPOTS_KEY, JSON.stringify([{ name, lat, lon, eye: EYE, at: Date.now() }, ...list].slice(0, SPOTS_MAX)));
    $(".sl-ask").hidden = true;
    toast(t("sl.spotSaved", { name }));
  });
  function openSilhouette() {
    if (!P.id || !pick || !M || M.down) return;
    const I = pointInfo();
    const prev = readJson(SIL_KEY, {});
    // 해·달 맞추기 설정에 대상·위치·해달을 넣고 이동. date 는 한 번만 쓰임(silhouette 이 다시 저장할 때 빠짐)
    st.set(SIL_KEY, JSON.stringify({ ...(prev && typeof prev === "object" ? prev : {}), id: P.id, body: P.body,
      lat: Math.round(I.p.lat * 1e5) / 1e5, lon: Math.round(I.p.lon * 1e5) / 1e5, eye: EYE, preset: -1, date: P.date }));
    ctx.go("#/shoot/silhouette");
  }

  refresh();
  setMode(mapMode);
  initMap();
}
