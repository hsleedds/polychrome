// 기상청 중기예보 공용 모듈(server/functions/_shared/kma-mid.js) · 날 단위 묶기(daily-agg.js) · 공용 파일 복사본 일치
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const M = await import("../server/functions/_shared/kma-mid.js");
const A = await import("../server/functions/_shared/daily-agg.js");
const { diffs } = await import("../tools/sync-shared.mjs");
const fx = (f) => readFileSync(fileURLToPath(new URL("./fixtures/kma-mid/" + f, import.meta.url)), "utf8");

test("중기: 공용 파일 복사본(kma·collect)이 원본과 같음", () => {
  assert.deepEqual(diffs(), [], "node tools/sync-shared.mjs 실행 필요");
});

test("중기: 최신 발표 tmFc (06·18시 KST + 30분)", () => {
  const at = (kst) => new Date(Date.parse(kst + "+09:00"));
  assert.equal(M.latestTmFc(at("2026-12-07T06:29:00")), "202612061800");
  assert.equal(M.latestTmFc(at("2026-12-07T06:30:00")), "202612070600");
  assert.equal(M.latestTmFc(at("2026-12-07T17:59:00")), "202612070600");
  assert.equal(M.latestTmFc(at("2026-12-07T18:45:00")), "202612071800");
  assert.equal(M.latestTmFc(at("2026-12-08T00:10:00")), "202612071800");
  assert.equal(M.latestTmFc(at("2027-01-01T03:00:00")), "202612311800", "해 넘김");
  assert.equal(M.prevTmFc("202612070600"), "202612061800");
  assert.equal(M.prevTmFc("202612071800"), "202612070600");
  assert.equal(M.tmFcIso("202612070600"), "2026-12-07T06:00:00+09:00");
});

test("중기: 가까운 구역·기온 도시 (확실한 코드만, 확인 필요 목록은 따로)", () => {
  const s = M.nearestMid(37.57, 126.98);
  assert.equal(s.ta.code, "11B10101"); assert.equal(s.land.regId, "11B00000");
  assert.equal(M.nearestMid(35.1, 129.04).ta.code, "11H20201");
  assert.equal(M.nearestMid(33.45, 126.56).land.regId, "11G00000");
  assert.equal(M.nearestMid(37.75, 128.9).land.regId, "11D20000", "강릉 = 강원영동");
  assert.equal(M.nearestMid(37.88, 127.73).land.regId, "11D10000", "춘천 = 강원영서");
  // 속초: 기본은 확실한 도시(강릉)로 대신, unverified 켜면 속초 코드
  assert.equal(M.nearestMid(38.2, 128.59).ta.name, "강릉");
  assert.equal(M.nearestMid(38.2, 128.59, { unverified: true }).ta.name, "속초");
  assert.equal(M.nearestMid(35.68, 139.69), null, "한국 밖");
  assert.equal(M.nearestMid(NaN, 127), null);
  // 표 검사: 코드 모양, 육상 구역 존재, 확실·확인 필요 겹침 없음
  const lands = new Set(M.LAND_REGIONS.map((r) => r.regId));
  const all = [...M.TA_CITIES, ...M.TA_CITIES_UNVERIFIED];
  for (const c of all) { assert.match(c.code, /^[12]1[A-H]\d{5}$/); assert.ok(lands.has(c.land), c.name); assert.ok(M.inKorea(c.lat, c.lon), c.name); }
  assert.equal(new Set(all.map((c) => c.code)).size, all.length);
  assert.equal(M.LAND_REGIONS.length, 10);
});

test("중기: 주소·응답 확인(정상·자료 없음·활용신청 전)", () => {
  const u = M.midUrl("getMidLandFcst", "a+b/c=", "11B00000", "202612070600");
  assert.match(u, /^https:\/\/apis\.data\.go\.kr\/1360000\/MidFcstInfoService\/getMidLandFcst\?/);
  assert.match(u, /serviceKey=a%2Bb%2Fc%3D/); assert.match(u, /dataType=JSON/); assert.match(u, /regId=11B00000/); assert.match(u, /tmFc=202612070600/);
  assert.throws(() => M.midUrl("getVilageFcst", "k", "x", "y"));
  assert.equal(M.midItem(fx("land-4to10.json")).item.regId, "11B00000");
  assert.equal(M.midItem(fx("nodata.json")).error, "kma_mid_no_data");
  assert.equal(M.midItem(fx("not-registered.xml")).error, "kma_mid_not_registered");
  assert.equal(M.midItem("<html>oops</html>").error, "kma_mid_non_json");
  assert.equal(M.midItem('{"response":{"header":{"resultCode":"30"}}}').error, "kma_mid_not_registered");
});

test("중기: 하늘 문구 → WMO", () => {
  const W = M.wfToWmo;
  assert.equal(W("맑음"), 0); assert.equal(W("구름많음"), 2); assert.equal(W("흐림"), 3);
  assert.equal(W("구름많고 비"), 61); assert.equal(W("흐리고 비"), 61); assert.equal(W("비"), 61);
  assert.equal(W("구름많고 눈"), 71); assert.equal(W("흐리고 눈"), 71);
  assert.equal(W("구름많고 비/눈"), 68); assert.equal(W("흐리고 눈/비"), 68);
  assert.equal(W("구름많고 소나기"), 80); assert.equal(W("흐리고 소나기"), 80);
  assert.equal(W(""), null); assert.equal(W(null), null); assert.equal(W("알 수 없음"), null);
});

test("중기: 육상·기온 응답 → 날별 행 (4~10일, 8~10일은 하루 한 값)", () => {
  const L = M.midItem(fx("land-4to10.json")).item, T = M.midItem(fx("ta-4to10.json")).item;
  const rows = M.parseMid(L, T, "202612070600");
  assert.deepEqual(rows.map((r) => r.date), ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]);
  assert.deepEqual(rows.map((r) => r.lead), [4, 5, 6, 7, 8, 9, 10]);
  const d5 = rows[1];
  assert.deepEqual(d5.am, { pop: 60, wf: "흐리고 비", code: 61 });
  assert.deepEqual(d5.pm, { pop: 70, wf: "구름많고 비/눈", code: 68 });
  assert.equal(d5.single, false); assert.equal(d5.tmin, -1); assert.equal(d5.tmax, 6);
  const d10 = rows[6];
  assert.equal(d10.single, true); assert.equal(d10.am.pop, 40); assert.equal(d10.pm.code, 71); assert.equal(d10.tmax, 5);
  assert.equal(M.dayPop(d5), 70);
  // 저장 행: 하루 한 값은 pp_day 만
  const dr = M.midDailyRows(rows, "202612070600", 108);
  assert.equal(dr[1].pp_am, 60); assert.equal(dr[1].pp_pm, 70); assert.equal(dr[1].pp_day, 70);
  assert.equal(dr[6].pp_am, null); assert.equal(dr[6].pp_day, 40);
  assert.equal(dr[0].issued_at, "2026-12-07T06:00:00+09:00"); assert.equal(dr[0].lead_d, 4); assert.equal(dr[0].source, "kma"); assert.equal(dr[0].model, "mid");
  assert.deepEqual(dr[1].extra, { wf_am: "흐리고 비", wf_pm: "구름많고 비/눈" });
});

test("중기: 예전 응답(3~10일)·한쪽만 있을 때", () => {
  const L = M.midItem(fx("land-3to10-old.json")).item;
  const rows = M.parseMid(L, null, "202612071800");
  assert.equal(rows[0].lead, 3); assert.equal(rows[0].date, "2026-12-10", "18시 발표도 발표일 + N일");
  assert.equal(rows[0].tmax, null); assert.equal(rows.length, 8);
  const onlyTa = M.parseMid(null, M.midItem(fx("ta-4to10.json")).item, "202612070600");
  assert.equal(onlyTa.length, 7); assert.equal(onlyTa[0].am, null); assert.equal(onlyTa[0].tmin, -3);
  assert.deepEqual(M.parseMid(null, null, "202612070600"), []);
});

/* ---------- 날 단위 묶기 ---------- */
const lab = (ms) => A.kstLabel(ms);
function hourly(fromKst, n, f) {
  const t0 = Date.parse(fromKst + ":00+09:00"), time = [], p = [], pp = [], t = [];
  for (let k = 0; k < n; k++) { const ms = t0 + k * 36e5, v = f(lab(ms), k); time.push(lab(ms)); p.push(v.p ?? 0); pp.push(v.pp ?? 10); t.push(v.t ?? 5); }
  return { time, p, pp, t };
}

test("날 묶음: 오전(01~12시 라벨)·오후(13~다음날 00시)·하루, 발표 전 칸 제외", () => {
  // 12-07 00:00 부터 3일, 12-08 오전에 비(05~07시 라벨 2mm씩, 확률 80)
  const H = hourly("2026-12-07T00:00", 72, (l) => {
    const d = l.slice(0, 10), h = +l.slice(11, 13);
    if (d === "2026-12-08" && h >= 5 && h <= 7) return { p: 2, pp: 80, t: 3 };
    if (d === "2026-12-08" && h === 15) return { t: 9 };
    return {};
  });
  const issued = Date.parse("2026-12-07T09:00:00+09:00");
  const rows = A.labelsToDaily(H, issued);
  const d0 = rows.find((r) => r.date === "2026-12-07");
  assert.equal(d0.pp_am, null, "발표(09시) 전에 시작한 오전 칸은 없음");
  assert.equal(d0.pp_pm, 10); assert.equal(d0.tmax, null, "하루 칸도 발표 전 시작");
  assert.equal(d0.lead_d, 0);
  const d1 = rows.find((r) => r.date === "2026-12-08");
  assert.equal(d1.lead_d, 1);
  assert.equal(d1.p_am, 6); assert.equal(d1.pp_am, 80); assert.equal(d1.p_pm, 0); assert.equal(d1.pp_day, 80); assert.equal(d1.p_day, 6);
  assert.equal(d1.tmax, 9); assert.equal(d1.tmin, 3);
  // 마지막 날: 다음 날 00시 라벨이 없으면 오후 칸은 없음(12시간 다 차야)
  const d2 = rows.find((r) => r.date === "2026-12-09");
  assert.equal(d2.pp_am, 10); assert.equal(d2.pp_pm, null); assert.equal(d2.pp_day, null);
  assert.equal(d2.tmax, 5, "기온은 20시간 이상이면 계산(23시간)");
  // 최대 리드
  assert.equal(A.labelsToDaily(H, issued, { maxLeadD: 1 }).length, 2);
  assert.deepEqual(A.labelsToDaily({ time: [] }, issued), []);
});

test("날 묶음: 기상청 단기 TMX·TMN 우선, PCP 라벨 해석은 상수 하나", () => {
  assert.equal(A.KMA_PCP_HOUR_ENDING, true);
  assert.equal(A.MET_PERIOD_STARTS_AT_TIME, true);
  assert.equal(A.kmaPcpLabel("20261208", "0500"), "2026-12-08T05:00");
  const items = [];
  for (let h = 0; h < 24; h++) {
    const ft = String(h).padStart(2, "0") + "00";
    items.push({ category: "TMP", fcstDate: "20261208", fcstTime: ft, fcstValue: "4" });
    items.push({ category: "POP", fcstDate: "20261208", fcstTime: ft, fcstValue: h === 10 ? "60" : "20" });
    items.push({ category: "PCP", fcstDate: "20261208", fcstTime: ft, fcstValue: h === 10 ? "1.0mm" : "강수없음" });
  }
  items.push({ category: "TMP", fcstDate: "20261209", fcstTime: "0000", fcstValue: "3" });
  items.push({ category: "POP", fcstDate: "20261209", fcstTime: "0000", fcstValue: "20" });
  items.push({ category: "PCP", fcstDate: "20261209", fcstTime: "0000", fcstValue: "강수없음" });
  items.push({ category: "TMX", fcstDate: "20261208", fcstTime: "1500", fcstValue: "7.0" });
  items.push({ category: "TMN", fcstDate: "20261208", fcstTime: "0600", fcstValue: "-1.0" });
  const mm = (v) => (/없음/.test(v) ? 0 : parseFloat(v));
  const k = A.kmaVilageToHourly(items, mm);
  assert.deepEqual(k.ext["2026-12-08"], { tmax: 7, tmin: -1 });
  const rows = A.labelsToDaily(k.hourly, Date.parse("2026-12-07T17:00:00+09:00"), { ext: k.ext });
  const r = rows.find((x) => x.date === "2026-12-08");
  assert.equal(r.tmax, 7); assert.equal(r.tmin, -1); assert.equal(r.p_am, 1); assert.equal(r.pp_am, 60); assert.equal(r.pp_pm, 20); assert.equal(r.lead_d, 1);
});

test("날 묶음: MET 1시간 + 6시간 묶음 → 시간 라벨 (6시간은 강수 6등분, 최고·최저)", () => {
  const ts = [];
  // 12-07 15:00Z(= 12-08 00 KST)부터 1시간 자료 12개, 그 뒤 6시간 묶음 2개(03Z, 09Z)
  const z0 = Date.parse("2026-12-07T15:00:00Z");
  for (let k = 0; k <= 12; k++) ts.push({ time: new Date(z0 + k * 36e5).toISOString(), data: { instant: { details: { air_temperature: 3 } }, ...(k < 12 ? { next_1_hours: { details: { precipitation_amount: k === 2 ? 1.5 : 0, probability_of_precipitation: k === 2 ? 70 : 5 } } } : {}) } });
  ts[12].data.next_6_hours = { details: { precipitation_amount: 3, probability_of_precipitation: 50, air_temperature_max: 8, air_temperature_min: 4 } };
  ts.push({ time: new Date(z0 + 18 * 36e5).toISOString(), data: { instant: { details: { air_temperature: 2 } }, next_6_hours: { details: { precipitation_amount: 0, probability_of_precipitation: 10, air_temperature_max: 5, air_temperature_min: 1 } } } });
  const h = A.metToHourly(ts);
  assert.equal(h.time[0], "2026-12-08T01:00"); assert.equal(h.time.length, 24);
  assert.equal(h.p[2], 1.5); assert.equal(h.pp[2], 70);
  assert.equal(h.p[12], 0.5, "6시간 3mm → 시간당 0.5"); assert.equal(h.pp[12], 50); assert.equal(h.tHi[12], 8); assert.equal(h.tLo[12], 4);
  const rows = A.labelsToDaily(h, Date.parse("2026-12-07T12:00:00Z"));
  const r = rows.find((x) => x.date === "2026-12-08");
  assert.equal(r.p_am, 1.5); assert.equal(r.pp_am, 70); assert.equal(r.p_pm, 3); assert.equal(r.pp_pm, 50);
  assert.equal(r.tmax, 8); assert.equal(r.tmin, 1);
});
