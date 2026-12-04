-- RainCatch(Polychrome) · golfwx(골프장 날씨, Roundcast·ShotLab 용) 응답 원료 캐시 (2026-12-04)
-- 실행: Supabase(polychrome 프로젝트) → SQL Editor → 전체 붙여넣기 → Run (여러 번 실행해도 안전)
-- 앱(anon)·로그인 사용자는 직접 읽지 못함. golfwx 서버 함수(service role)만 사용.
-- 호출 횟수 제한은 sql/01 의 fn_rate · hit_rate 를 그대로 쓴다.
-- 키: 'kma:<ncst|ultra|vilage>:<nx>_<ny>:<base_date><base_time>' (기상청 격자·발표) · 'om:<lat>_<lon>' (Open-Meteo 0.05° 칸)
-- 유효 시간(함수에서 판단): 실황 10분 · 초단기 10분 · 단기 30분 · Open-Meteo 60분

create table if not exists public.wx_cache (
  k          text primary key,
  body       jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table public.wx_cache enable row level security;
revoke all on public.wx_cache from anon, authenticated;

do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('polychrome-wx-cache-clean', '40 * * * *',
    $c$ delete from public.wx_cache where fetched_at < now() - interval '6 hours' $c$);
exception when others then raise notice 'cron 예약 생략: %', sqlerrm; end $$;
