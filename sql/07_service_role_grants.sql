-- RainCatch 12-07 (적용 완료: 마이그레이션 20261207_raincatch_service_role_grants, _all)
-- 서버 함수(service_role)가 서버 전용 표·함수에 권한이 없어 캐시 저장·호출 제한이 동작하지 않았음 → service_role에만 추가.
-- anon·authenticated 권한은 바꾸지 않음(RLS로 막힌 그대로).
grant select, insert, update, delete on table public.wx_cache to service_role;
grant select, insert, update, delete on table
  public.kma_cache, public.fn_rate, public.air_station, public.air_cache, public.collect_state,
  public.fc_snapshot, public.obs_asos, public.score_daily, public.air_forecast_cache, public.weights,
  public.app_config, public.private_config, public.aurora_log, public.mag_obs, public.fn_cache
  to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
