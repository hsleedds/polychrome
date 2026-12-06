/* juso 함수의 순수 부분(시험용): 검색어 다듬기 · 도로명주소 응답 → 짧은 모양 */
import { utmkToWgs84 } from "./utmk.js";

/** 도로명주소 API가 막는 특수문자·SQL 예약어를 빼고 60자까지 (API 안내: 특수문자·SQL 예약어 포함 시 오류) */
export function cleanKeyword(q) {
  let s = String(q || "").replace(/[%=><\[\]{}"'`;\\|^*+?!@#$&~]/g, " ");
  s = s.replace(/\b(OR|SELECT|INSERT|DELETE|UPDATE|CREATE|DROP|EXEC|UNION|FETCH|DECLARE|TRUNCATE)\b/gi, " ");
  s = s.replace(/\s+/g, " ").trim().slice(0, 60);
  return s.length >= 2 ? s : "";
}

/** 검색 응답(results.juso[]) → [{road, jibun, zip, bd, key:{admCd,rnMgtSn,udrtYn,buldMnnm,buldSlno}}] */
export function shapeSearch(j, max = 5) {
  const c = j?.results?.common;
  if (!c || String(c.errorCode) !== "0") return { error: c ? String(c.errorCode) + " " + (c.errorMessage || "") : "bad_response", list: [] };
  const list = (j.results.juso || []).slice(0, max).map((x) => ({
    road: x.roadAddr || x.roadAddrPart1 || "", jibun: x.jibunAddr || "", zip: x.zipNo || "", bd: x.bdNm || "",
    key: { admCd: x.admCd, rnMgtSn: x.rnMgtSn, udrtYn: x.udrtYn, buldMnnm: x.buldMnnm, buldSlno: x.buldSlno },
  })).filter((x) => x.road && x.key.admCd && x.key.rnMgtSn);
  return { error: null, list };
}

/** 좌표 응답(results.juso[0].entX/entY, UTM-K) → {lat, lon} (소수 6자리) 또는 null */
export function shapeCoord(j) {
  const e = j?.results?.juso?.[0];
  const x = parseFloat(e?.entX), y = parseFloat(e?.entY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const p = utmkToWgs84(x, y);
  if (!(p.lat > 32 && p.lat < 39.5 && p.lon > 124 && p.lon < 132)) return null;
  return { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) };
}
