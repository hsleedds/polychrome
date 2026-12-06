/* 리드별 정확도 묶기 (순수 모듈: 화면·네트워크 없음) — sql/08 의 pc_lead_group 과 같은 기준.
 * HS 12-07 「더 합리적인 걸로」: 예보 출처가 바뀌는 지점에 맞춘 5묶음 + 「전날 저녁」 조각.
 *   h0-6  몇 시간 전(0~6시간, 기상청 초단기) · d1 전날(6시간 넘고 다음 날까지) · d2-3 2~3일 전(단기 끝)
 *   d4-7  4~7일 전(중기 오전·오후) · d8-10 8~10일 전(중기 하루 단위)
 * 저장 단위: 'h1'…'h6' · 'd0'…'d10' · 'prev-evening' (accuracy_tier.lead_bucket, 묶음 합계는 '*') */

export const LEAD_GROUPS = Object.freeze(["h0-6", "d1", "d2-3", "d4-7", "d8-10", "prev-evening"]);
export const WIN_ORDER = Object.freeze(["1h", "3h", "day", "am", "pm", "d24"]);

/** 저장 단위 → 묶음 (모르는 값은 null) */
export function leadGroup(b) {
  const s = String(b ?? "");
  if (/^h\d+$/.test(s) || s === "0-5h") return "h0-6";
  const m = /^d(\d+)$/.exec(s);
  if (m) {
    const n = +m[1];
    if (n <= 1) return "d1";
    if (n <= 3) return "d2-3";
    if (n <= 7) return "d4-7";
    if (n <= 10) return "d8-10";
    return null;
  }
  return s === "prev-evening" ? "prev-evening" : null;
}

/** 저장 단위 정렬 키: h1…h6 < d0…d10 < 나머지 */
const bucketKey = (b) => {
  const h = /^h(\d+)$/.exec(b); if (h) return +h[1];
  const d = /^d(\d+)$/.exec(b); if (d) return 100 + +d[1];
  return 1000;
};

/**
 * accuracy_tier 행 → 묶음 순서대로 [{group, total:[행], fine:[행]}] (행이 없는 묶음은 빠짐).
 * total = lead_bucket '*'(묶음 합계), fine = 1일(1시간) 단위. 정렬: 기관·모델 → 칸 → 리드.
 * 묶음 합계 행이 없으면(옛 자료) fine 만.
 */
export function groupAccuracy(rows) {
  const by = new Map(LEAD_GROUPS.map((g) => [g, { group: g, total: [], fine: [] }]));
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r) continue;
    const g = r.lead_group && by.has(r.lead_group) ? r.lead_group : leadGroup(r.lead_bucket);
    if (!g || !by.has(g)) continue;
    (r.lead_bucket === "*" ? by.get(g).total : by.get(g).fine).push(r);
  }
  const wi = (w) => { const i = WIN_ORDER.indexOf(w); return i < 0 ? 99 : i; };
  const cmp = (a, b) => `${a.source}/${a.model}`.localeCompare(`${b.source}/${b.model}`) || wi(a.win) - wi(b.win) || bucketKey(a.lead_bucket) - bucketKey(b.lead_bucket);
  return [...by.values()].filter((x) => x.total.length || x.fine.length).map((x) => ({ ...x, total: x.total.sort(cmp), fine: x.fine.sort(cmp) }));
}
