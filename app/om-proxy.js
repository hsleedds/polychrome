/* Open-Meteo 호출을 우리 서버 캐시(Edge Function om)로 돌리는 스위치 — HS 12-06 결정 ①
 * 깃발 om_proxy 가 켜지면(서버 함수 배포 뒤) 모든 Open-Meteo 주소를 …/functions/v1/om?u= 로 감싼다.
 * 상용 키는 서버에만 있다(화면 코드에 키 없음). 꺼져 있으면 원래 주소 그대로. */
import { SB_URL } from "./config.js";
let on = false;
export function setOmProxy(v) { on = !!v; }
export const omProxyOn = () => on;
const OM = /^https:\/\/(api|air-quality-api|geocoding-api)\.open-meteo\.com\//;
export function viaOm(url) {
  return on && OM.test(String(url)) ? `${SB_URL}/functions/v1/om?u=${encodeURIComponent(url)}` : url;
}
