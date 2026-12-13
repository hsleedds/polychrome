/* Polychrome — 앱 설정 (공개 값만. 비밀 키는 Supabase Secrets에만 둔다) */
export const APP_VERSION = "2026.11.25a";
export const SB_URL = "https://wyeailynedvmxzwffuas.supabase.co";
export const SB_KEY = "sb_publishable_Ze9Ifm0_a1XYZd3-00CDUQ_YIrsbfv0"; // publishable(공개) 키

/* 기능 스위치 기본값. 서버 app_config 표(key,value)가 있으면 그 값이 우선.
   원칙: 핵심 날씨(kma 덮어쓰기·미세먼지 줄·기관 비교)만 켜 두고 나머지는 모두 꺼 둔다. */
export const DEFAULT_FLAGS = Object.freeze({
  kma: true,          // 기상청 동네예보 덮어쓰기 (한국 도시)
  air: true,          // 미세먼지 줄 (air 함수 없으면 조용히 숨김)
  consensus: true,    // 기관 비교·합의 예보
  gps_public: true,   // 「내 위치」 전체 공개 (위치기반서비스사업 신고 수리 제2144호, HS 12-08)
  radar: false,
  aurora_alert: false,
  aurora_cams: true,  // 오로라 도시 「실시간 카메라」 카드 (data/aurora-cams.json, 탭해야 YouTube 로드)
  aurora_seen: false, // 「봤다/못 봤다」 버튼
  places: false,      // 카카오 장소 검색(server/functions/places) — 쓰지 않음(HS 12-07: 유료 → OSM 색인으로 대체)
  // 개발용 Nominatim 장소 검색(1초 1회 정책이라 손님에게는 안 씀). 시험할 때만 켬.
  nominatim_dev: false,
  // HS 12-07 — 도로명·지번 주소 검색(서버 함수 juso, 도로명주소 API 승인키 JUSO_KEY). 함수 배포·키 넣은 뒤 true.
  juso: false,
  tides: false,
  buildings: false,
  maps: false,
  push: false,
  quakes: false,
  // SPEC 11 — 우리 예측(합의 확률·보정 강수량·노을/무지개 판정·오로라 지수) 화면 표시.
  // 기상예보업 등록 전까지 off: 기관 예보를 출처와 함께 그대로, 판정 대신 「조건」만 보여 준다.
  own_forecast: false,
  // SPEC 12 — 「해외 모델 하나로」·「직접 설정」을 Pro로 잠글지. 테스트 기간(off)에는 누구나 전부 사용.
  // 켜면 잠금 표시 + 기상청 우선으로 표시 (Pro 결제는 아직 없음 — 잠금 화면만).
  pro_gate: false,
  // SPEC 4.7 — 드론 공역 확인. 정적 자료(data/drone/kr.json, AIP Korea 좌표)로 브라우저 안에서만 판정 —
  // 서버·키·외부 호출 없음, 「비행 가능」 단정 없이 경고·공식 링크만 보여 주므로 기본 on.
  drone_zones: true,
  // VWorld 공역 레이어 프록시(server/functions/drone-zones, VWORLD_KEY 필요). 배포 전까지 off.
  drone_zones_server: false,
  // HS 12-06 — 출사 기능 이용권: 첫 7일 무료 → 기능별 광고 1번 = 24시간(로그인하면 광고 1번 = 모든 기능 24시간). 화산·지진은 항상 무료.
  // 지금 광고는 시험용 화면(app/ui/adgate.js). 관리자는 항상 열림.
  ad_gate: false, // HS 12-13: 광고 빼고 한 달간 모든 기능 열기 → 2027-01-13쯤 다시 켤지 결정
  // HS 12-06 결정 ① — Open-Meteo를 서버 캐시(Edge Function om)로: 같은 5 km 칸은 30분에 한 번만 부름.
  // om 함수 배포·OPEN_METEO_KEY 넣은 뒤 true. 꺼져 있으면 브라우저가 Open-Meteo를 바로 부름(개발용 무료 API).
  om_proxy: false,
  // SPEC 12 — 기상청 중기예보(4~10일)를 「기상청 우선」·직접 설정에서 쓰기. 공공데이터포털 「기상청_중기예보 조회서비스」
  // 활용신청 승인 + kma 함수(mid 포함) 배포 뒤 true. 꺼져 있으면 「준비 중」, 4~10일은 Open-Meteo 자동.
  kma_mid: false,
  // HS 12-08 — 공용 서버 함수(라운드캐스트 모든 앱). 함수 배포 + 공공데이터포털 활용신청 승인(또는 API허브 키) 뒤 true.
  // obsnow: 날씨 화면 「지금 관측(기상청 ○○ 관측소)」 줄 — 3시간 안 관측만 보임(공공데이터포털 ASOS는 전날까지라 API허브 키가 있어야 실제로 보임)
  obsnow: false,
  // roadwx: 출사 예보·드론 화면 「가는 길 도로 상태」 카드 (기상청 CCTV 도로날씨 — 눈·안개·비 판독, 노면 결빙 자료는 없음)
  roadwx: false,
  // HS 12-08 — 기상특보 띠·태풍 카드(서버 함수 alerts, 라운드캐스트 공용). 기상청 발표 그대로 + 출처, 우리 판정 없음.
  // alerts 함수 배포 + 공공데이터포털 「기상청_기상특보」·「기상청_태풍정보」 활용신청 승인 뒤 true.
  alerts: false,
});

export const MAX_CITIES = 5;
export const CACHE_MIN = 15;            // 예보 캐시 (분)
export const MODELS_CACHE_MIN = 30;     // 기관 비교 캐시 (분)

export const DEFAULT_CITY = Object.freeze({
  id: "kr-11110", name_ko: "서울 종로구", name_en: "Jongno, Seoul",
  lat: 37.5735, lon: 126.979, tz: "Asia/Seoul", country: "KR",
});

/* SPEC 4.6 — 오로라 도시 기본 5곳 (날씨 도시와 별도 저장) */
export const DEFAULT_AURORA_CITIES = Object.freeze([
  { id: "au-tromso", name_ko: "트롬쇠", name_en: "Tromsø", lat: 69.6492, lon: 18.9553, tz: "Europe/Oslo", country: "NO" },
  { id: "au-reykjavik", name_ko: "레이캬비크", name_en: "Reykjavík", lat: 64.1466, lon: -21.9426, tz: "Atlantic/Reykjavik", country: "IS" },
  { id: "au-rovaniemi", name_ko: "로바니에미", name_en: "Rovaniemi", lat: 66.5039, lon: 25.7294, tz: "Europe/Helsinki", country: "FI" },
  { id: "au-yellowknife", name_ko: "옐로나이프", name_en: "Yellowknife", lat: 62.454, lon: -114.3718, tz: "America/Edmonton", country: "CA" },
  { id: "au-fairbanks", name_ko: "페어뱅크스", name_en: "Fairbanks", lat: 64.8378, lon: -147.7164, tz: "America/Anchorage", country: "US" },
]);

export const ATTRIBUTION = Object.freeze([
  { key: "kma", url: "https://www.data.go.kr/" },
  { key: "openmeteo", url: "https://open-meteo.com/" },
  { key: "met", url: "https://api.met.no/" },
  { key: "airkorea", url: "https://www.airkorea.or.kr/" },
  { key: "cams", url: "https://atmosphere.copernicus.eu/" },
  { key: "noaa", url: "https://www.swpc.noaa.gov/" },
  { key: "usgs", url: "https://earthquake.usgs.gov/" },
  { key: "geonames", url: "https://www.geonames.org/" },
  { key: "osm", url: "https://www.openstreetmap.org/copyright" }, // 장소 검색 색인(ODbL) — HS 12-07
  { key: "tabler", url: "https://tabler.io/icons" },
]);
