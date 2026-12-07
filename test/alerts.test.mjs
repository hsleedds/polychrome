// 기상특보·태풍·예보구역 공용 모듈(server/functions/_shared/kma-alerts.js) · 구역 표 · 앱 쪽 표시 도우미
// 응답 예시(test/fixtures/kma-alerts/)는 문서의 필드 이름으로 직접 만든 것 — 실제 응답과 대조 「확인 필요」
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const A = await import("../server/functions/_shared/kma-alerts.js");
const M = await import("../server/functions/_shared/kma-mid.js");
const { ZONES } = await import("../server/functions/_shared/kma-zones-data.js");
const { checkFiles } = await import("../tools/fetch-kma-zones.mjs");
const { diffs } = await import("../tools/sync-shared.mjs");
const fx = (f) => readFileSync(fileURLToPath(new URL("./fixtures/kma-alerts/" + f, import.meta.url)), "utf8");

test("특보: 공용 파일 복사본(alerts) 일치 · 구역 표 JSON↔JS 일치", () => {
  assert.deepEqual(diffs().filter((d) => d.startsWith("alerts/")), [], "node tools/sync-shared.mjs 실행 필요");
  assert.equal(checkFiles(), null);
  assert.ok(ZONES.length > 200);
});

test("특보: 응답 확인(정상·자료 없음·활용신청 전)", () => {
  const ok = A.dataGoItems(fx("pwn-status.json"));
  assert.equal(ok.items.length, 2);
  assert.deepEqual(A.dataGoItems(fx("nodata.json")), { items: [], total: 0 });
  assert.deepEqual(A.dataGoItems(fx("not-registered.xml")), { error: "not_approved" });
  assert.deepEqual(A.dataGoItems('{"response":{"header":{"resultCode":"30"}}}'), { error: "not_approved" });
  assert.deepEqual(A.dataGoItems("<html>"), { error: "non_json" });
  assert.match(A.pwnStatusUrl("a+b/c="), /WthrWrnInfoService\/getPwnStatus\?serviceKey=a%2Bb%2Fc%3D&.*dataType=JSON/);
  assert.match(A.typFcstUrl("k", "202612080400", "7"), /getTyphoonFcst\?.*tmFc=202612080400&typSeq=7/);
});

test("특보: 현황 글 → 종류·단계·구역", () => {
  const st = A.parsePwnStatus(A.dataGoItems(fx("pwn-status.json")).items[0]);
  assert.equal(st.issuedAt, "2026-12-08T10:00:00+09:00");
  assert.equal(st.effectiveAt, "2026-12-08T11:00:00+09:00");
  assert.deepEqual(st.active.map((w) => w.kind + w.level), ["건조경보", "건조주의보", "강풍주의보", "한파주의보", "풍랑주의보"]);
  assert.equal(st.active[0].kindKey, "dry"); assert.equal(st.active[0].levelKey, "warning");
  assert.deepEqual(st.active[1].areas[2], { label: "경상남도", subs: ["김해", "양산", "창원"] });
  assert.deepEqual(st.active[2].areas.map((a) => a.label), ["울릉도.독도", "서해5도"]);
  assert.equal(st.preliminary.length, 2);
  assert.equal(st.preliminary[0].kind, "대설"); assert.equal(st.preliminary[0].levelKey, "preliminary");
  assert.match(st.preliminary[0].when, /12월 09일 새벽/);
  assert.deepEqual(st.preliminary[0].areas[0], { label: "강원도", subs: ["강원북부산지", "강원중부산지"] });
  assert.deepEqual(A.parseWarnText("o 없음"), []);
  assert.deepEqual(A.splitAreas("부산, 경상남도(김해, 양산)"), [{ label: "부산", subs: null }, { label: "경상남도", subs: ["김해", "양산"] }]);
});

test("특보: 지점 → 시·군·구 → 해당 특보 (구역 / 같은 시·도 일부)", () => {
  const st = A.parsePwnStatus(A.dataGoItems(fx("pwn-status.json")).items[0]);
  const at = (lat, lon) => { const p = A.nearestZone(lat, lon, ZONES); return { p, a: A.alertsForPlace(st, p) }; };
  // 강릉: 건조경보(구역) — 경보가 먼저
  let r = at(37.75, 128.88);
  assert.deepEqual([r.p.prov, r.p.name], ["강원", "강릉시"]);
  assert.equal(r.a[0].kind + r.a[0].level, "건조경보"); assert.equal(r.a[0].match, "area");
  // 같은 강원 안이라 건조주의보(속초·고성)는 「일부」, 대설 예비특보도 「일부」
  assert.ok(r.a.some((x) => x.kind === "건조" && x.level === "주의보" && x.match === "province"));
  assert.ok(r.a.some((x) => x.kind === "대설" && x.preliminary && x.match === "province"));
  // 부산(시 전체)
  r = at(35.18, 129.08);
  assert.equal(r.p.prov, "부산");
  assert.deepEqual(r.a.map((x) => [x.kind, x.match]), [["건조", "area"]]);
  // 포항(경북 괄호 안)
  r = at(36.02, 129.36);
  assert.deepEqual(r.a.map((x) => [x.kind, x.match]), [["건조", "area"]]);
  // 울릉도 — 시·도 밖 특수 구역(강풍), 같은 경북 건조주의보는 「일부」
  r = at(37.48, 130.9);
  assert.equal(r.p.name, "울릉군");
  assert.deepEqual(r.a.map((x) => [x.kind, x.match]), [["강풍", "area"], ["건조", "province"]]);
  // 서울: 동북권(노원) = 한파 해당, 서남권(관악) = 일부
  r = at(37.65, 127.06);
  assert.equal(r.p.name, "노원구");
  assert.deepEqual(r.a.map((x) => [x.kind, x.match]), [["한파", "area"]]);
  r = at(37.48, 126.95);
  assert.equal(r.p.name, "관악구");
  assert.deepEqual(r.a.map((x) => [x.kind, x.match]), [["한파", "province"]]);
  // 가평(경기 괄호 안)
  r = at(37.83, 127.51);
  assert.deepEqual(r.a.map((x) => [x.kind, x.match]), [["한파", "area"]]);
  // 제주 산지 = 제주시·서귀포시 둘 다
  assert.deepEqual(at(33.25, 126.56).a.map((x) => x.match), ["area"]);
  // 대전: 해당 없음
  assert.deepEqual(at(36.35, 127.38).a, []);
  // 한국 밖 / 바다 멀리
  assert.equal(A.nearestZone(35.68, 139.69, ZONES), null);
  assert.equal(A.nearestZone(36, 125.0, ZONES), null, "60 km 넘게 바다");
});

test("특보: 같은 이름 다른 시·도(고성군 강원·경남) · 앞부분만 짝", () => {
  const st = { active: A.parseWarnText("o 건조주의보 : 강원도(고성군평지)\no 호우주의보 : 경상남도(남해)"), preliminary: [] };
  assert.equal(A.alertsForPlace(st, { prov: "강원", name: "고성군" })[0].match, "area");
  assert.equal(A.alertsForPlace(st, { prov: "경남", name: "고성군" }).find((x) => x.kind === "건조"), undefined);
  assert.equal(A.alertsForPlace(st, { prov: "경남", name: "남해군" })[0].match, "area");
  assert.equal(A.alertsForPlace(st, { prov: "경남", name: "고성군" })[0].match, "province", "남해 ≠ 고성");
  assert.equal(A.matchArea({ label: "전북자치도", subs: null }, { prov: "전북", name: "전주시" }), "area");
  assert.equal(A.matchArea({ label: "광주", subs: null }, { prov: "경기", name: "광주시" }), null, "광주광역시 ≠ 경기 광주");
});

test("태풍: 살아 있는 태풍(최신 발표만, 소멸·오래된 것 뺌) · 진로 · 가장 가까운 거리", () => {
  const now = new Date("2026-12-08T05:00:00+09:00");
  const act = A.activeTyphoons(A.dataGoItems(fx("typ-info.json")).items, now);
  assert.equal(act.length, 1, "6번(48시간 지남)·5번(소멸)은 뺌");
  const t = act[0];
  assert.equal(t.seq, "7"); assert.equal(t.name, "시험"); assert.equal(t.tmFc, "202612080400");
  assert.deepEqual([t.now.lat, t.now.lon, t.now.ps, t.now.ws, t.now.r15], [24.5, 128.0, 970, 35, 300]);
  const track = A.parseTrack(A.dataGoItems(fx("typ-fcst.json")).items);
  assert.equal(track.length, 5); assert.equal(track[0].time, "2026-12-08T15:00:00+09:00"); assert.equal(track[1].r70, 140);
  // 서귀포 근처를 지나감 → 거의 0~수십 km, 12-09 오후 무렵
  const c = A.closestApproach([t.now, ...track], 33.25, 126.56, { now });
  assert.ok(c.km < 120, String(c.km));
  assert.ok(c.at > "2026-12-09T03:00:00Z" && c.at < "2026-12-09T09:00:00Z", c.at);
  // 서울: 500 km 안
  const s = A.closestApproach([t.now, ...track], 37.57, 126.98, { now });
  assert.ok(s.km > 100 && s.km < 500, String(s.km));
  // 5일 넘는 점(12-14)은 안 봄: 12-14 점은 빼고 12-13 05시(5일)까지만 이어 봄 → 멀다
  const far = A.closestApproach([t.now, ...track], 45, 145, { now });
  assert.ok(far.km > 200, String(far.km));
  assert.ok(A.closestApproach([t.now, ...track], 45, 145, { now, hours: 200 }).km < 5, "기간을 늘리면 그 점까지");
  assert.ok(Date.parse(far.at) <= now.getTime() + 120 * 3600e3);
  assert.equal(A.closestApproach([], 37, 127), null);
  assert.equal(A.closestApproach(track, NaN, 127), null);
  assert.equal(A.typPoint({ fcLat: "30", fcLon: "130", fcTm: "202612090000", fcPs: 990 }).ps, 990, "다른 필드 이름도 받음");
});

test("예보구역: 중기 기온 도시 코드 대조(맞음 · 틀림 → 공식 코드 · 끝난 구역 뺌)", () => {
  // 예시 목록의 원주 코드는 로직 시험용으로 지어낸 값(실제 코드 아님)
  const zones = A.parseZones(A.dataGoItems(fx("fcst-zones.json")).items);
  assert.equal(zones.length, 6);
  const now = new Date("2026-12-08T00:00:00Z");
  const r = A.verifyMidCodes(zones, { TA_CITIES: M.TA_CITIES.slice(0, 2), TA_CITIES_UNVERIFIED: M.TA_CITIES_UNVERIFIED.filter((c) => ["속초", "원주", "목포"].includes(c.name)) }, now);
  const by = Object.fromEntries(r.map((x) => [x.name, x]));
  assert.equal(by["서울"].ok, true); assert.equal(by["인천"].ok, true);
  assert.equal(by["속초"].ok, true);
  assert.equal(by["원주"].ok, false, "끝난 구역 코드는 틀림으로");
  assert.deepEqual(by["원주"].official.map((o) => o.regId), ["11D20402"]);
  assert.equal(by["목포"].ok, false); assert.deepEqual(by["목포"].official, []);
  assert.equal(by["목포"].list, "TA_CITIES_UNVERIFIED");
});

test("앱: 특보 화면 값(alertsView) — 해당 없음 null · 태풍은 500 km·5일 안만 · 깃발 꺼지면 안 보임", async () => {
  const { alertsView, peekAlerts, TYPHOON_KM } = await import("../app/alerts.js");
  const { setFlags, cachePut } = await import("../app/data.js");
  const { alertsHTML, warnName } = await import("../app/ui/alerts.js");
  const { serverLatLon } = await import("../app/privacy.js");
  const now = new Date("2026-12-08T05:00:00+09:00");
  assert.equal(alertsView({ ok: true, alerts: [], typhoons: [] }, now), null);
  assert.equal(alertsView({ ok: true, alerts: null, typhoons: null, error: "not_approved" }, now), null, "활용신청 전 = 숨김");
  const j = {
    ok: true, place: { prov: "강원", name: "강릉시" }, status: { issuedAt: "2026-12-08T10:00:00+09:00" },
    alerts: [{ kind: "건조", kindKey: "dry", level: "경보", levelKey: "warning", match: "area", areaText: "강원도(강릉시평지)" }],
    typhoons: [
      { name: "가까운", nameEn: "NEAR", issuedAt: "2026-12-08T04:00:00+09:00", closest: { km: 120, at: "2026-12-09T06:00:00Z" }, track: [] },
      { name: "먼", nameEn: "FAR", issuedAt: "2026-12-08T04:00:00+09:00", closest: { km: TYPHOON_KM + 1, at: "2026-12-09T06:00:00Z" } },
      { name: "늦은", nameEn: "LATE", issuedAt: "2026-12-08T04:00:00+09:00", closest: { km: 50, at: "2026-12-14T00:00:00Z" } },
    ],
  };
  const v = alertsView(j, now);
  assert.equal(v.items.length, 1); assert.deepEqual(v.typhoons.map((x) => x.nameEn), ["NEAR"]);
  const city = { id: "kr-9-2", lat: 37.7519, lon: 128.8761, tz: "Asia/Seoul", country: "KR" };
  setFlags({ alerts: false });
  cachePut("alerts:" + serverLatLon(city.lat, city.lon), v, false);
  assert.equal(peekAlerts(city), null, "깃발 꺼짐");
  setFlags({ alerts: true });
  const html = alertsHTML(city, "metric");
  assert.match(html, /건조경보/); assert.match(html, /lv-warning/); assert.match(html, /wx-typhoon/);
  assert.equal(peekAlerts({ ...city, country: "JP", lat: 35.6, lon: 139.7 }), null, "한국 밖");
  assert.equal(warnName({ kind: "대설", level: "예비특보", kindKey: "snow", levelKey: "preliminary", preliminary: true }), "대설예비특보");
  setFlags({ alerts: false });
});
