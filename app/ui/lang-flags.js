/* 언어 국기 버튼 — Roundcast처럼 동그라미 안에 국기. 이모지 국기는 기기마다 다르게(윈도우는 글자로) 보여서 SVG로 직접 그림. */
import { LANGS } from "../i18n.js";

let uid = 0;
const star = (cx, cy, r, rot = 0) => {
  const p = [];
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2 + rot, rr = i % 2 ? r * 0.4 : r;
    p.push((cx + rr * Math.cos(a)).toFixed(2) + "," + (cy + rr * Math.sin(a)).toFixed(2));
  }
  return `<polygon points="${p.join(" ")}" fill="#FFDE00"/>`;
};
// 32×32 칸, 가운데 원으로 잘라 씀
const BODY = {
  // 한국: 태극 무늬만 (HS 12-06) — 작은 동그라미에서는 건곤감리가 점처럼 뭉개져서 뺌
  ko: () => `<rect width="32" height="32" fill="#fff"/>
      <g transform="rotate(33.7 16 16)"><circle cx="16" cy="16" r="11" fill="#0047A0"/><path d="M5 16a11 11 0 0 1 22 0z" fill="#CD2E3A"/>
      <circle cx="10.5" cy="16" r="5.5" fill="#CD2E3A"/><circle cx="21.5" cy="16" r="5.5" fill="#0047A0"/></g>`,
  en: () => {
    let s = `<rect width="32" height="32" fill="#fff"/>`;
    for (let i = 0; i < 7; i++) s += `<rect y="${i * 32 / 6.5}" width="32" height="${32 / 13}" fill="#B22234"/>`;
    s += `<rect width="16" height="17.2" fill="#3C3B6E"/>`;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) s += `<circle cx="${3 + c * 3.4 + (r % 2) * 1.7}" cy="${3 + r * 3.6}" r="0.75" fill="#fff"/>`;
    return s;
  },
  ja: () => `<rect width="32" height="32" fill="#fff"/><circle cx="16" cy="16" r="7.2" fill="#BC002D"/>`,
  zh: () => `<rect width="32" height="32" fill="#DE2910"/>${star(9.5, 11, 4.6)}${star(15.5, 6.5, 1.5, 0.6)}${star(18, 9.5, 1.5, 0.9)}${star(18, 13.5, 1.5, 0)}${star(15.5, 16.5, 1.5, 0.6)}`,
  es: () => `<rect width="32" height="32" fill="#AA151B"/><rect y="8" width="32" height="16" fill="#F1BF00"/>`,
  fr: () => `<rect width="32" height="32" fill="#fff"/><rect width="10.7" height="32" fill="#002654"/><rect x="21.3" width="10.7" height="32" fill="#CE1126"/>`,
};

/** 동그란 국기 SVG */
export function flagSvg(code, size = 28) {
  const id = "fc" + (++uid);
  const body = (BODY[code] || BODY.en)();
  return `<svg class="flag-svg" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><defs><clipPath id="${id}"><circle cx="16" cy="16" r="16"/></clipPath></defs><g clip-path="url(#${id})">${body}</g><circle cx="16" cy="16" r="15.5" fill="none" stroke="rgba(0,0,0,.18)"/></svg>`;
}

/** 국기 버튼 줄 (설정 화면 등) — 누르면 data-set="lang" data-v=코드 */
export function flagRow(current) {
  return `<div class="lang-flags" role="radiogroup">${LANGS.map((l) => `<button type="button" class="flag-btn${l.code === current ? " on" : ""}" role="radio" aria-checked="${l.code === current}" data-set="lang" data-v="${l.code}" lang="${l.code}" title="${l.label}">${flagSvg(l.code, 23)}<span>${l.label}</span></button>`).join("")}</div>`;
}

/** 화면 위 작은 동그라미 버튼 + 펼치는 국기 메뉴. onPick(code) */
export function mountLangButton(host, current, onPick) {
  const wrap = document.createElement("div");
  wrap.className = "lang-pop";
  wrap.innerHTML = `<button type="button" class="lang-home" aria-haspopup="menu" aria-expanded="false" title="Language">${flagSvg(current, 21)}</button>
    <div class="lang-menu" role="menu" hidden>${LANGS.map((l) => `<button type="button" class="flag-btn${l.code === current ? " on" : ""}" role="menuitemradio" aria-checked="${l.code === current}" data-lang="${l.code}" lang="${l.code}" title="${l.label}" aria-label="${l.label}">${flagSvg(l.code, 20)}</button>`).join("")}</div>`;
  const btn = wrap.querySelector(".lang-home"), menu = wrap.querySelector(".lang-menu");
  const close = () => { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); document.removeEventListener("click", outside, true); };
  const outside = (e) => { if (!wrap.contains(e.target)) close(); };
  btn.addEventListener("click", () => {
    const open = menu.hidden; menu.hidden = !open; btn.setAttribute("aria-expanded", String(open));
    if (open) { document.addEventListener("click", outside, true); menu.querySelector(".on")?.focus(); }
  });
  menu.addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (!b) return; close(); if (b.dataset.lang !== current) onPick(b.dataset.lang); });
  wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { close(); btn.focus(); } });
  host.appendChild(wrap);
  return wrap;
}
