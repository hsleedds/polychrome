/* 「가는 길 도로 상태」 카드 — 출사 예보·드론 화면 공용 (HS 12-08, 깃발 roadwx)
 * 목적지 주변 고속도로 CCTV 도로날씨(기상청)를 바로 보여 주고, 내 위치를 쓸 수 있으면(관리자 또는 gps_public)
 * 버튼을 눌렀을 때만 위치를 받아 「내 위치 → 목적지」 직선 3 km 안 지점을 출발→도착 순으로 보여 준다.
 * 눈·결빙·안개는 맨 위에 크게. 값은 기상청 판독 그대로 + 시각 + 출처(우리 판정 없음, SPEC §11 A).
 * 위치는 폰 안에서만 — 서버로는 5 km 칸(app/road-wx.js → roundForServer). */
import { t } from "../i18n.js";
import { esc } from "./dom.js";
import { icon } from "../icons.js";
import { flag, getRoadWx } from "../data.js";
import { inKorea, roadPointPath, roadRoutePath, roadView, wxKeys } from "../road-wx.js";

const ICON = { ice: "snow", snow: "snow", fog: "fog", rain: "rain", clear: "clear-day" };
const kmNum = (v) => (v == null ? "–" : String(v < 10 ? Math.round(v * 10) / 10 : Math.round(v)));
const kmTxt = (v) => (v == null ? "–" : kmNum(v) + " km");
const hhmm = (iso) => (iso ? String(iso).slice(11, 16) : "–");

function wxText(p) {
  const ks = wxKeys(p);
  if (!ks.length) return esc(p?.wx?.text || "–");
  const [kind, lv] = ks;
  return esc(t(kind) + (lv ? ` (${t(lv)})` : ""));
}
function pointRow(p, mode, big) {
  const where = mode === "route" ? t("rw.alongKm", { km: kmNum(p.along_km) }) : kmTxt(p.dist_km);
  const ago = p.age_min != null && p.age_min >= 0 ? ` · ${esc(t("rw.ago", { min: p.age_min }))}` : "";
  return `<li class="rw-pt${big ? " rw-haz rw-" + esc(p.hazard) : ""}">${icon(ICON[p.wx?.kind] || "cloud", { cls: "sm" })}
    <span class="rw-wx">${wxText(p)}</span><span class="rw-name">${esc(p.name)}</span>
    <span class="rw-meta muted tiny">${esc(where)} · ${esc(hhmm(p.time))}${ago}</span></li>`;
}
function bodyHTML(r, destName) {
  const v = roadView(r);
  if (!v) return null;
  const head = v.mode === "route"
    ? `<p class="muted tiny">${esc(t("rw.route", { dest: destName || "", km: v.routeKm ?? "–", buf: v.buffer ?? 3 }))}</p>`
    : `<p class="muted tiny">${esc(t("rw.near", { km: v.radius ?? 20 }))}</p>`;
  if (!v.n) return head + `<p class="muted">${esc(t("rw.none"))}</p>`;
  const haz = v.hazards.length ? `<ul class="rw-list rw-hazards">${v.hazards.map((p) => pointRow(p, v.mode, true)).join("")}</ul>` : `<p>${esc(t("rw.noHaz", { n: v.n }))}</p>`;
  const rest = v.others.length
    ? `<details class="rw-more"${v.hazards.length ? "" : " open"}><summary>${esc(t("rw.others", { n: v.others.length }))}</summary><ul class="rw-list">${v.others.map((p) => pointRow(p, v.mode, false)).join("")}</ul></details>`
    : "";
  return head + haz + rest;
}

/** el(빈 section) 안에 카드를 그린다. dest = {lat, lon, name}. 깃발 꺼짐·한국 밖·서버 미승인이면 숨김. */
export function mountRoadCard(el, dest, ctx) {
  if (!el) return;
  const hide = () => { el.hidden = true; el.innerHTML = ""; };
  if (!flag("roadwx") || !dest || !inKorea(dest.lat, dest.lon)) return hide();
  const my = String((+el.dataset.seq || 0) + 1);
  el.dataset.seq = my;
  const canGps = !!(ctx?.gpsEnabled?.() && ctx?.getGpsCity);
  const foot = `<p class="sf-src muted tiny">${esc(t("rw.src"))}</p><p class="muted tiny">${esc(t("rw.note"))}</p>`;
  const btn = canGps ? `<button type="button" class="chip-btn rw-route-btn">${icon("arrow", { cls: "sm" })} ${esc(t("rw.routeBtn"))}</button>` : "";
  const frame = (inner) => `<h3 class="card-h">${icon("line", { cls: "sm" })} ${esc(t("rw.title"))}</h3>${btn}<div class="rw-body" aria-live="polite">${inner}</div>${foot}`;
  el.hidden = false;
  el.classList.add("rw-card");
  el.innerHTML = frame(`<div class="spin" aria-hidden="true"></div>`);
  const show = (r) => {
    if (el.dataset.seq !== my || !el.isConnected) return;
    const html = bodyHTML(r, dest.name);
    if (html == null) return hide(); // 미승인·미배포·오류 → 조용히 숨김
    el.querySelector(".rw-body").innerHTML = html;
  };
  getRoadWx(roadPointPath(dest.lat, dest.lon, 20)).then(show).catch(hide);
  el.querySelector(".rw-route-btn")?.addEventListener("click", async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const body = el.querySelector(".rw-body");
    body.innerHTML = `<div class="spin" aria-hidden="true"></div>`;
    const me = await ctx.getGpsCity().catch(() => null);
    if (el.dataset.seq !== my) return;
    b.disabled = false;
    if (!me) { body.innerHTML = `<p class="muted">${esc(t("rw.gpsFail"))}</p>`; return; }
    getRoadWx(roadRoutePath(me, dest)).then(show).catch(hide);
  });
}
