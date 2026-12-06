// ⚠ 복사본 — 원본: server/functions/_shared/daily-agg.js (고친 뒤 node tools/sync-shared.mjs)
// 날 단위(오전·오후·하루) 예보 묶기 — Deno·Node 공용 순수 로직. 수집기(collect)가 fc_daily 행을 만들 때 쓴다.
// 원본은 이 파일(server/functions/_shared/daily-agg.js). collect 폴더 복사본은 tools/sync-shared.mjs 가 만든다.
// 테스트: test/daily-agg.test.mjs
//
// 칸 정의(KST, 기상청 중기예보와 같음): 오전 = D 00–12시, 오후 = D 12–24시, 하루 = D 00–24시.
// 시간별 자료는 「그 시각까지 1시간」 라벨(강수량·확률) → 오전 = 라벨 D 01…12시, 오후 = D 13…23시 + D+1 00시.
// 기온(순간값)도 같은 라벨 D 01시…D+1 00시를 쓴다(실측 채점 sql/08 과 같은 기준).
// 칸이 발표 전에 시작했으면(이미 지난 시간 포함) 그 칸은 만들지 않는다. 칸이 다 차지 않으면(12시간 미만) 값 없음.
// 값: 강수확률 = 칸 안 시간별 최대(근사, sql/04 의 칸 Brier 와 같음) · 강수량 = 합 · 최고·최저 = 칸 안 극값(20시간 이상일 때).

const H = 3600e3;

/* 누적 시간 해석 — 바꿀 일이 생기면 이 두 값만 고친다(수집기 collect 도 같은 값을 씀).
 * MET_PERIOD_STARTS_AT_TIME: MET Norway next_1_hours / next_6_hours 는 timeseries 의 time 「부터」 1·6시간
 *   (api.met.no 문서: "next_1_hours: parameters which applies to the next 1 hour") → true 가 문서대로.
 * KMA_PCP_HOUR_ENDING: 기상청 단기예보 PCP(1시간 강수량)·POP 를 fcstTime 「까지」 1시간으로 볼지.
 *   공식 문서는 「fcstTime 의 1시간 강수량」으로만 적혀 있어 분명하지 않다. 초단기 RN1 과 같이 관측 관례(그 시각까지 1시간)로 본다 → true.
 *   첫 실측 비교에서 1시간 어긋남이 보이면 false 로(그러면 fcstTime 「부터」 1시간 = 라벨 +1시간). */
export const MET_PERIOD_STARTS_AT_TIME = true;
export const KMA_PCP_HOUR_ENDING = true;
/** "YYYY-MM-DDTHH:MM"(KST 벽시계) → ms */
export const kstMs = (s) => Date.parse(String(s).slice(0, 16) + ":00+09:00");
/** ms → "YYYY-MM-DDTHH:MM"(KST) */
export const kstLabel = (ms) => new Date(ms + 9 * H).toISOString().slice(0, 16);
/** ms → KST 날짜 */
export const kstDate = (ms) => new Date(ms + 9 * H).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 864e5);
const r1 = (v) => Math.round(v * 10) / 10;

/**
 * 시간별(라벨 = 그 시각까지 1시간, KST) → 날별 행.
 * hourly: {time:[KST 라벨], p?:[mm], pp?:[%], t?:[°C], tHi?:[], tLo?:[]} — tHi/tLo 가 있으면 기온 대신 그 시간의 최고·최저(6시간 묶음 자료용)
 * issuedMs: 발표(또는 수집) 시각. opts.ext: {[date]: {tmax?, tmin?}} — 기관이 따로 준 최고·최저(기상청 단기 TMX·TMN)가 있으면 그 값 우선.
 * opts.maxLeadD: 최대 리드(일, 기본 10)
 * 반환 [{date, lead_d, pp_am, pp_pm, pp_day, p_am, p_pm, p_day, tmin, tmax, n_am, n_pm, n_t}] — 쓸 값이 하나라도 있는 날만
 */
export function labelsToDaily(hourly, issuedMs, opts = {}) {
  const T = hourly?.time || [];
  const maxLead = opts.maxLeadD ?? 10, ext = opts.ext || {};
  const by = new Map(); // ms → index
  T.forEach((t, i) => by.set(kstMs(t), i));
  const v = (arr, i) => (arr && i != null && arr[i] != null && Number.isFinite(+arr[i]) ? +arr[i] : null);
  const d0 = kstDate(issuedMs);
  const dates = [...new Set(T.map((t) => String(t).slice(0, 10)))].sort();
  // 오후 칸은 다음 날 00시 라벨까지 쓰므로 날짜 목록에 마지막 날의 전날까지 포함됨(라벨이 있는 날짜 기준)
  const out = [];
  for (const date of dates) {
    const lead = dayDiff(date, d0);
    if (lead < 0 || lead > maxLead) continue;
    const start = Date.parse(date + "T00:00:00+09:00");
    const win = (fromH, toH) => { // 라벨 (start+fromH, start+toH] 의 인덱스 (없는 시간은 null)
      const ii = [];
      for (let h = fromH + 1; h <= toH; h++) ii.push(by.get(start + h * H) ?? null);
      return ii;
    };
    const agg = (ii, winStart) => {
      if (winStart < issuedMs - 60e3) return { pp: null, p: null, n: 0 }; // 발표 전에 시작한 칸
      const P = ii.map((i) => v(hourly.p, i)), PP = ii.map((i) => v(hourly.pp, i));
      const nP = P.filter((x) => x != null).length, nPP = PP.filter((x) => x != null).length;
      const full = ii.length;
      return {
        p: nP === full ? r1(P.reduce((a, b) => a + b, 0)) : null,
        pp: nPP === full ? Math.max(...PP) : null,
        n: Math.max(nP, nPP),
      };
    };
    const am = agg(win(0, 12), start), pm = agg(win(12, 24), start + 12 * H);
    const day = start >= issuedMs - 60e3 ? win(0, 24) : null;
    let tmax = null, tmin = null, nT = 0;
    if (day) {
      const hi = day.map((i) => v(hourly.tHi || hourly.t, i)).filter((x) => x != null);
      const lo = day.map((i) => v(hourly.tLo || hourly.t, i)).filter((x) => x != null);
      nT = Math.min(hi.length, lo.length);
      if (nT >= 20) { tmax = Math.max(...hi); tmin = Math.min(...lo); }
      const e = ext[date];
      if (e && e.tmax != null && Number.isFinite(+e.tmax)) tmax = +e.tmax;
      if (e && e.tmin != null && Number.isFinite(+e.tmin)) tmin = +e.tmin;
    }
    const pp_day = am.pp != null && pm.pp != null ? Math.max(am.pp, pm.pp) : null;
    const p_day = am.p != null && pm.p != null ? r1(am.p + pm.p) : null;
    const row = { date, lead_d: lead, pp_am: am.pp, pp_pm: pm.pp, pp_day, p_am: am.p, p_pm: pm.p, p_day, tmin, tmax, n_am: am.n, n_pm: pm.n, n_t: nT };
    if ([row.pp_am, row.pp_pm, row.p_am, row.p_pm, row.tmin, row.tmax].some((x) => x != null)) out.push(row);
  }
  return out;
}

/**
 * MET Norway locationforecast(complete) timeseries → 시간 라벨 배열 (KST).
 * 처음 약 2.5일은 1시간 자료(next_1_hours), 그 뒤는 6시간 묶음(next_6_hours, UTC 00·06·12·18시 시작 = KST 09·15·21·03시 → 오전·오후 칸 경계와 맞음).
 * 6시간 묶음: 강수량은 6등분, 확률은 6시간 모두에 같은 값, 기온은 묶음 최고·최저(air_temperature_max/min, 없으면 시작·끝 순간값).
 * 겹치면 1시간 자료가 우선. 반환 {time, p, pp, tHi, tLo}
 */
export function metToHourly(timeseries) {
  const ts = Array.isArray(timeseries) ? timeseries : [];
  const inst = new Map(); for (const e of ts) inst.set(Date.parse(e.time), e?.data?.instant?.details || {});
  const num = (x) => (x == null || !Number.isFinite(+x) ? null : +x);
  const slot = new Map(); // 라벨 ms → {p, pp, hi, lo, k:1|6}
  const shift = MET_PERIOD_STARTS_AT_TIME ? 0 : -H; // false 면 time 「까지」의 기간으로 봄
  for (const e of ts) {
    const t0 = Date.parse(e.time) + shift, n1 = e?.data?.next_1_hours?.details;
    if (!n1) continue;
    const ti = num(inst.get(t0 + H)?.air_temperature);
    slot.set(t0 + H, { p: num(n1.precipitation_amount), pp: num(n1.probability_of_precipitation), hi: ti, lo: ti, k: 1 });
  }
  for (const e of ts) {
    const t0 = Date.parse(e.time) + (MET_PERIOD_STARTS_AT_TIME ? 0 : -6 * H), n6 = e?.data?.next_6_hours?.details;
    if (!n6 || e?.data?.next_1_hours) continue;
    const a = num(inst.get(t0)?.air_temperature), b = num(inst.get(t0 + 6 * H)?.air_temperature);
    const hi = num(n6.air_temperature_max) ?? (a != null && b != null ? Math.max(a, b) : a ?? b);
    const lo = num(n6.air_temperature_min) ?? (a != null && b != null ? Math.min(a, b) : a ?? b);
    const p = num(n6.precipitation_amount), pp = num(n6.probability_of_precipitation);
    for (let h = 1; h <= 6; h++) {
      const L = t0 + h * H;
      if (slot.get(L)?.k === 1) continue;
      slot.set(L, { p: p == null ? null : p / 6, pp, hi, lo, k: 6 });
    }
  }
  const keys = [...slot.keys()].sort((x, y) => x - y);
  return {
    time: keys.map(kstLabel),
    p: keys.map((k) => slot.get(k).p), pp: keys.map((k) => slot.get(k).pp),
    tHi: keys.map((k) => slot.get(k).hi), tLo: keys.map((k) => slot.get(k).lo),
  };
}

/** 기상청 fcstDate·fcstTime → 강수 라벨(KMA_PCP_HOUR_ENDING 에 따라 그대로 또는 +1시간) */
export function kmaPcpLabel(fcstDate, fcstTime) {
  const lab = `${fcstDate.slice(0, 4)}-${fcstDate.slice(4, 6)}-${fcstDate.slice(6, 8)}T${fcstTime.slice(0, 2)}:00`;
  return KMA_PCP_HOUR_ENDING ? lab : kstLabel(kstMs(lab) + H);
}
/**
 * 기상청 단기예보 item 목록 → 시간 라벨 배열 + 최고·최저(TMX·TMN).
 * PCP·POP 의 라벨은 kmaPcpLabel(KMA_PCP_HOUR_ENDING) 로, 기온(TMP)은 fcstTime 그대로.
 */
export function kmaVilageToHourly(items, mmFn) {
  const rows = new Map(), ext = {};
  const num = (x) => (x == null || x === "" || !Number.isFinite(+x) ? null : +x);
  for (const it of items || []) {
    const lab = `${it.fcstDate.slice(0, 4)}-${it.fcstDate.slice(4, 6)}-${it.fcstDate.slice(6, 8)}T${it.fcstTime.slice(0, 2)}:00`;
    const at = (l) => { const r = rows.get(l) || {}; rows.set(l, r); return r; };
    const r = at(lab);
    if (it.category === "POP") at(kmaPcpLabel(it.fcstDate, it.fcstTime)).pp = num(it.fcstValue);
    else if (it.category === "PCP") at(kmaPcpLabel(it.fcstDate, it.fcstTime)).p = mmFn ? mmFn(it.fcstValue) : num(it.fcstValue);
    else if (it.category === "TMP") r.t = num(it.fcstValue);
    else if (it.category === "TMX" || it.category === "TMN") {
      const d = lab.slice(0, 10); (ext[d] = ext[d] || {})[it.category === "TMX" ? "tmax" : "tmin"] = num(it.fcstValue);
    }
  }
  const time = [...rows.keys()].sort();
  return { hourly: { time, p: time.map((t) => rows.get(t).p ?? null), pp: time.map((t) => rows.get(t).pp ?? null), t: time.map((t) => rows.get(t).t ?? null) }, ext };
}

/** 날별 행 → fc_daily 저장 행 */
export function toDailyRows(rows, { source, model, issued_at, stn }) {
  return rows.map((r) => ({
    source, model, issued_at, stn, target_date: r.date, lead_d: r.lead_d,
    pp_am: r.pp_am, pp_pm: r.pp_pm, pp_day: r.pp_day, p_am: r.p_am, p_pm: r.p_pm, p_day: r.p_day,
    tmin: r.tmin, tmax: r.tmax, extra: null,
  }));
}
