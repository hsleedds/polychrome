/* 지역 추가 (날씨 도시 / 오로라 도시) */
import { searchRegions } from "../data/regions-kr.js";
import { geocode } from "../data.js";
import { t, lang, dataLang } from "../i18n.js";
import { esc, header, toast } from "./dom.js";
import { icon } from "../icons.js";
import { MAX_CITIES } from "../config.js";
import { searchOsm, OSM_COPYRIGHT } from "../places-index.js";

/** 한국 OSM 색인 결과(골프장·산·명소 등) → 지역 추가 목록 모양. 시·군·구 목록과 같은 자리는 뺀다(HS 12-15: 「남부cc」가 지역 추가에서 안 나옴) */
export function osmToCities(osm, local = []) {
  const sq = (s) => String(s || "").replace(/\s+/g, ""); // 「설악산 국립공원」=「설악산국립공원」
  return (osm || []).filter((o) => !local.some((l) => Math.abs(l.lat - o.lat) < 0.01 && Math.abs(l.lon - o.lon) < 0.01))
    .filter((o, i, a) => a.findIndex((x) => sq(x.nko) === sq(o.nko) && Math.abs(x.lat - o.lat) < 0.2 && Math.abs(x.lon - o.lon) < 0.2) === i)
    .map((o) => ({ id: o.id, name_ko: o.nko, name_en: o.nen, lat: o.lat, lon: o.lon, tz: "Asia/Seoul", country: "KR", sub: o.sub, src: "osm", tier: o.tier }));
}

export function renderSearch(root, ctx, mode = "weather") {
  const aur = mode === "aurora";
  // 지역 추가에서 그냥 나가면 메인 도시 장으로 돌아가게 (「지역 추가」 장에 머물지 않도록)
  if (!aur) ctx.pagerIdx = null;
  // 왼쪽 뒤로 버튼과 함께, 눈에 잘 띄는 「취소」 글자 버튼도 오른쪽에 둠
  const cancelBtn = `<button class="text-btn" data-act="back">${esc(t("cancel"))}</button>`;
  root.innerHTML = header(aur ? t("aurora.addCity") : t("city.add"), { backLabel: t("back"), right: cancelBtn }) + `
    <div class="search pad">
      <label class="search-box">${icon("search", { cls: "sm" })}<input type="search" id="q" autocomplete="off" enterkeyhint="search" placeholder="${esc(t(aur ? "search.placeholderWorld" : "search.placeholder"))}" aria-label="${esc(t("search.label"))}"></label>
      ${!aur && !ctx.store.canAdd() ? `<p class="notice">${esc(t("city.full", { n: MAX_CITIES }))} <a href="#/settings">${esc(t("city.manage"))}</a></p>` : ""}
      <ul class="results" aria-live="polite"></ul>
      <p class="muted tiny">${esc(t(aur ? "search.hintWorld" : "search.hint"))}</p>
    </div>`;
  const q = root.querySelector("#q"), ul = root.querySelector(".results");
  let items = [], seq = 0, tm = 0, offline = false;
  const L = dataLang();
  const row = (r, k) => `<li><button class="result" data-k="${k}"><span class="r-n">${esc(L === "en" ? r.name_en : r.name_ko)}</span><span class="r-s muted">${esc(r.sub || (r.country === "KR" ? (L === "en" ? "Korea" : "대한민국") : ""))}</span></button></li>`;
  const draw = (local, remote, loading) => {
    // 이름이 검색어와 똑같은 곳(「부산」→ 부산광역시, 「남부cc」→ 남부CC)은 시·군·구 목록보다 위로(12-15 가상 시험)
    const exact = remote.filter((x) => x.src === "osm" && x.tier === 0);
    items = [...exact, ...local, ...remote.filter((x) => !exact.includes(x))];
    ul.innerHTML = items.map(row).join("") + (loading ? `<li class="muted"><span class="spin sm" aria-hidden="true"></span> ${esc(t("search.searching"))}</li>` : "") +
      (!loading && !items.length && q.value.trim() ? `<li class="muted">${esc(t(offline ? "search.offline" : "search.none"))}</li>` : "") +
      (items.some((x) => x.src === "osm") ? `<li class="muted tiny"><a href="${OSM_COPYRIGHT}" target="_blank" rel="noopener">${esc(t("pl.osmAttr"))}</a></li>` : "");
  };
  q.addEventListener("input", () => {
    const v = q.value.trim(), my = ++seq;
    const local = aur ? [] : searchRegions(v, 12);
    clearTimeout(tm);
    if (v.length < 2) { draw(local, [], false); return; }
    draw(local, [], true);
    tm = setTimeout(async () => {
      const label = (k) => t("pl.k." + k);
      const [osmRaw, g] = await Promise.all([
        aur ? Promise.resolve([]) : searchOsm(v, { lang: L === "en" ? "en" : "ko", label }).catch(() => []),
        geocode(v, L).catch(() => []),
      ]);
      if (my !== seq) return;
      offline = !!g.failed && !osmRaw.length;
      const osm = osmToCities(osmRaw, local);
      const near = (a, x) => a.some((l) => Math.abs(l.lat - x.lat) < 0.05 && Math.abs(l.lon - x.lon) < 0.05);
      // 한국 목록·OSM 결과와 겹치는 지오코딩 결과(같은 좌표 근처)는 뺌
      const geo = g.filter((x) => !near(local, x) && !near(osm, x)).map((x) => ({ ...x, sub: L === "en" ? x.sub_en : x.sub_ko }));
      draw(local, [...osm, ...geo], false);
    }, 380);
  });
  ul.addEventListener("click", (e) => {
    const b = e.target.closest("[data-k]"); if (!b) return;
    const r = items[+b.dataset.k];
    const c = { id: r.id, name_ko: r.name_ko, name_en: r.name_en, lat: r.lat, lon: r.lon, tz: r.tz, country: r.country };
    const res = aur ? ctx.store.addAurora(c) : ctx.store.addCity(c);
    const nm = L === "en" ? c.name_en : c.name_ko;
    if (res === "ok") { toast(t("city.added", { city: nm })); if (!aur) ctx.pagerIdx = null; ctx.back(); }
    else toast(t("city.err." + res, { n: MAX_CITIES }));
  });
  setTimeout(() => q.focus(), 50);
}
