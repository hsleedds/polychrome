-- RainCatch(Polychrome) · 리드(며칠 전 예보)별 정확도 — 날 단위 예보 표 + 1일 단위 채점 + 5묶음 가중치·화면 표 (2026-12-07)
-- 실행: Supabase(polychrome) → SQL Editor → 전체 붙여넣기 → Run (여러 번 실행해도 안전). 선행: 03_verify.sql, 04_score.sql, 07
-- 이 파일은 표·열·함수를 **추가하거나 함수를 바꾸기만** 한다(create or replace). 표·자료를 지우지 않는다.
--
-- HS 결정
--   · 12-05: 정확도는 리드 1일 단위로 모두 계산하고 화면에서만 묶는다.
--   · 12-07 「더 합리적인 걸로」 → 화면·가중치 묶음 = 예보 출처가 바뀌는 지점에 맞춘 5묶음(묶음 안 비교가 공정하도록):
--       h0-6   몇 시간 전  리드 0–6시간 (기상청 초단기 구간, 나중에 레이더)
--       d1     전날        6시간 넘고 다음 날(D+1)까지 (당일 6시간 넘는 예보 포함). 「전날 저녁」(17–21시 발표) 조각은 따로 그대로
--       d2-3   2~3일 전    D+2..D+3 (기상청 단기 끝 = 글피)
--       d4-7   4~7일 전    D+4..D+7 (기상청 중기 오전·오후 구간)
--       d8-10  8~10일 전   D+8..D+10 (기상청 중기 하루 단위 구간)
-- 저장 단위(score_daily.lead_bucket): 'h1'…'h6'(리드 시간, 올림) · 'd0'…'d10'(대상 날짜 − 발표 날짜, KST) · 'prev-evening' · 'all'(일관성)
-- 칸(win): 시간 자료 '1h' | '3h' | 'day'(낮 06–18) — sql/04 와 같음
--          날 자료  'am'(00–12시) | 'pm'(12–24시) | 'd24'(하루) — 기상청 중기와 같은 칸, fc_daily 에서
--   날 칸 비: 예보 = 확률 ≥ 50% 또는 강수량 ≥ 0.5mm(화면 isWet 과 같음), 실측 = 그 칸 합계 ≥ 0.1mm (12시간 모두 있어야)
--   최고·최저: 'd24' 칸에서, 실측은 ASOS 시간값의 최고·최저(라벨 D 01시…D+1 00시, 20시간 이상). 순간값이라 실제 일 최고보다 약간 낮을 수 있음.

-- ───────────────────────────── 1) 날 단위 예보 스냅샷 (덮어쓰지 않음) ─────────────────────────────
create table if not exists public.fc_daily (
  source      text not null,               -- 'kma' | 'om' | 'met'
  model       text not null,               -- kma: 'mid'(중기) | 'vilage'(단기 묶음), om: 모델 id, met: 'locationforecast'
  issued_at   timestamptz not null,         -- 발표 시각 (om: 수집 시각을 정시로 자른 값)
  fetched_at  timestamptz not null default now(),
  stn         int not null,                 -- ASOS 지점
  target_date date not null,                -- 대상 날짜(KST)
  lead_d      int not null,                 -- 대상 날짜 − 발표 날짜(KST, 일)
  pp_am real, pp_pm real, pp_day real,      -- 강수확률 % (시간 자료는 칸 안 최대, 기상청 중기는 발표 값. 8~10일은 pp_day 만)
  p_am  real, p_pm  real, p_day  real,      -- 강수량 mm (칸 합계, 기상청 중기는 없음)
  tmin  real, tmax real,                    -- 최저·최고 °C
  extra jsonb,                              -- 기상청 중기 하늘 문구 {wf_am, wf_pm} 또는 {wf}
  unique (source, model, issued_at, stn, target_date)
);
create index if not exists fc_daily_target on public.fc_daily (target_date);
create index if not exists fc_daily_stn_target on public.fc_daily (stn, target_date);
alter table public.fc_daily enable row level security;
revoke all on public.fc_daily from anon, authenticated;
grant select, insert, update, delete on public.fc_daily to service_role;

-- ───────────────────────────── 2) 채점 표에 열 추가 (최고·최저기온) ─────────────────────────────
alter table public.score_daily add column if not exists tmax_abs_err_sum double precision;
alter table public.score_daily add column if not exists tmax_bias_sum    double precision;   -- Σ(예보 − 실측)
alter table public.score_daily add column if not exists tmax_n           int not null default 0;
alter table public.score_daily add column if not exists tmin_abs_err_sum double precision;
alter table public.score_daily add column if not exists tmin_bias_sum    double precision;
alter table public.score_daily add column if not exists tmin_n           int not null default 0;

-- ───────────────────────────── 3) 리드 계산 ─────────────────────────────
-- 1일(또는 1시간) 단위 저장 값
create or replace function public.pc_lead_fine(p_issued timestamptz, p_target timestamptz) returns text
language sql stable set search_path = '' as $$
  select case
    when p_issued is null or p_target is null or p_target <= p_issued then null
    when extract(epoch from (p_target - p_issued)) <= 6 * 3600
      then 'h' || greatest(1, ceil(extract(epoch from (p_target - p_issued)) / 3600.0)::int)
    else 'd' || ((p_target at time zone 'Asia/Seoul')::date - (p_issued at time zone 'Asia/Seoul')::date)
  end
$$;
-- 저장 값 → 화면·가중치 5묶음 (+ 'prev-evening' 그대로). 그 밖('all', 옛 구간 이름, d11 이상)은 null
create or replace function public.pc_lead_group(p_bucket text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_bucket ~ '^h[0-9]+$' or p_bucket = '0-5h' then 'h0-6'
    when p_bucket in ('d0', 'd1') then 'd1'
    when p_bucket in ('d2', 'd3') then 'd2-3'
    when p_bucket in ('d4', 'd5', 'd6', 'd7') then 'd4-7'
    when p_bucket in ('d8', 'd9', 'd10') then 'd8-10'
    when p_bucket = 'prev-evening' then 'prev-evening'
    else null end
$$;

-- ───────────────────────────── 4) 시간 단위 채점 (sql/04 를 바꿈: 리드 구간만 새 기준, 나머지 그대로) ─────────────────────────────
create or replace function public.pc_score_day(p_day date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d  date := coalesce(p_day, (now() at time zone 'Asia/Seoul')::date - 1);
  t0 timestamptz := (d::timestamp at time zone 'Asia/Seoul');
  t1 timestamptz := ((d + 1)::timestamp at time zone 'Asia/Seoul');
  n_pairs int; n_rows int;
begin
  drop table if exists _p, _pe, _u;

  create temp table _p on commit drop as
  select f.source, f.model, f.issued_at, f.stn, f.target_time,
         extract(hour from f.target_time at time zone 'Asia/Seoul')::int as hh,
         extract(epoch from (f.target_time - f.issued_at)) / 3600.0 as lead_h,
         f.p_mm::double precision as p_mm, f.pp::double precision as pp,
         f.t::double precision as ft, f.cloud::double precision as fcloud,
         case when f.pp is null and f.p_mm is null then null
              else (coalesce(f.pp, 0) >= 50 or coalesce(f.p_mm, 0) >= 0.5) end as fw,
         case when o.rn_missing or o.rn is null then null else o.rn::double precision end as rn,
         case when o.rn_missing or o.rn is null then null else o.rn >= 0.1 end as ow,
         o.t::double precision as ot,
         (o.cloud_total * 10)::double precision as ocloud
  from public.fc_snapshot f
  join public.obs_asos o on o.stn = f.stn and o.obs_time = f.target_time
  where f.target_time >= t0 and f.target_time < t1 and f.target_time > f.issued_at;
  get diagnostics n_pairs = row_count;

  create temp table _pe on commit drop as
  select distinct on (source, model, stn) source, model, stn, issued_at
  from (select distinct source, model, stn, issued_at from _p) i
  where (issued_at at time zone 'Asia/Seoul')::date = d - 1
    and extract(hour from issued_at at time zone 'Asia/Seoul') between 17 and 21
  order by source, model, stn, issued_at desc;

  create temp table _u on commit drop as
  with h as (
    select source, model, issued_at, stn, '1h'::text as win, target_time as tt, fw, ow, pp, p_mm, rn,
           ft, ot, fcloud, ocloud, null::int as f_on, null::int as o_on, null::int as f_end, null::int as o_end
    from _p
  ), w as (
    select source, model, issued_at, stn, win,
           min(target_time) as tt,
           case when count(pp) = 0 and count(p_mm) = 0 then null
                else (coalesce(max(pp), 0) >= 50 or coalesce(sum(p_mm), 0) >= 0.5) end as fw,
           sum(rn) >= 0.1 as ow,
           max(pp) as pp, sum(p_mm) as p_mm, sum(rn) as rn,
           null::double precision as ft, null::double precision as ot,
           null::double precision as fcloud, null::double precision as ocloud,
           min(hh) filter (where fw) as f_on, min(hh) filter (where ow) as o_on,
           max(hh) filter (where fw) as f_end, max(hh) filter (where ow) as o_end,
           count(*) as n, count(rn) as n_obs, count(fw) as n_fw, max(need) as need
    from (
      select p.*, '3h'::text as win, p.hh / 3 as k, 3 as need from _p p
      union all
      select p.*, 'day'::text, 0, 12 from _p p where p.hh between 7 and 18
    ) x
    group by source, model, issued_at, stn, win, k
  ), wc as (
    select source, model, issued_at, stn, win, tt, fw, ow, pp, p_mm, rn, ft, ot, fcloud, ocloud,
           f_on, o_on, f_end, o_end
    from w where n = need and n_obs = need and n_fw = need
  ), allrows as (
    select * from h union all select * from wc
  )
  select a.*, public.pc_lead_fine(a.issued_at, a.tt) as bucket from allrows a
  union all
  select a.*, 'prev-evening' from allrows a join _pe e using (source, model, stn, issued_at);

  -- 시간 칸만 지우고 다시 씀(날 칸 am/pm/d24 는 pc_score_day_daily 가 관리)
  delete from public.score_daily where day = d and win in ('1h', '3h', 'day');

  insert into public.score_daily (day, source, model, lead_bucket, win,
    hits, misses, false_alarms, correct_neg, brier_sum, brier_n,
    abs_err_sum, fc_sum, obs_sum, n_amount, mae_mm, bias_ratio, cat_hits,
    heavy10_hits, heavy10_misses, heavy10_fa, heavy30_hits, heavy30_misses, heavy30_fa,
    onset_err_sum, onset_n, end_err_sum, end_n, t_abs_err_sum, t_n, cloud_abs_err_sum, cloud_n, updated_at)
  select d, source, model, bucket, win,
    count(*) filter (where fw and ow),
    count(*) filter (where not fw and ow),
    count(*) filter (where fw and not ow),
    count(*) filter (where not fw and not ow),
    sum(power(least(pp, 100) / 100.0 - (case when ow then 1 else 0 end), 2)) filter (where pp is not null),
    count(*) filter (where pp is not null),
    sum(abs(p_mm - rn)) filter (where am),
    sum(p_mm) filter (where am),
    sum(rn) filter (where am),
    count(*) filter (where am),
    (sum(abs(p_mm - rn)) filter (where am) / nullif(count(*) filter (where am), 0))::real,
    (sum(p_mm) filter (where am) / nullif(sum(rn) filter (where am), 0))::real,
    count(*) filter (where am and public.pc_mm_cat(p_mm) = public.pc_mm_cat(rn)),
    count(*) filter (where p_mm >= 10 and rn >= 10),
    count(*) filter (where p_mm < 10 and rn >= 10),
    count(*) filter (where p_mm >= 10 and rn < 10),
    count(*) filter (where p_mm >= 30 and rn >= 30),
    count(*) filter (where p_mm < 30 and rn >= 30),
    count(*) filter (where p_mm >= 30 and rn < 30),
    sum(abs(f_on - o_on)) filter (where f_on is not null and o_on is not null),
    count(*) filter (where f_on is not null and o_on is not null),
    sum(abs(f_end - o_end)) filter (where f_end is not null and o_end is not null),
    count(*) filter (where f_end is not null and o_end is not null),
    sum(abs(ft - ot)) filter (where ft is not null and ot is not null),
    count(*) filter (where ft is not null and ot is not null),
    sum(abs(fcloud - ocloud)) filter (where fcloud is not null and ocloud is not null),
    count(*) filter (where fcloud is not null and ocloud is not null),
    now()
  from (select u.*, ((fw or ow) and p_mm is not null and rn is not null) as am
        from _u u where fw is not null and ow is not null and bucket is not null) z
  group by source, model, bucket, win;
  get diagnostics n_rows = row_count;

  update public.score_daily s set rel = r.rel
  from (
    select source, model, bucket, win, jsonb_object_agg(b::text, jsonb_build_array(n, w)) as rel
    from (select source, model, bucket, win, least(floor(pp / 10)::int, 9) as b,
                 count(*) as n, count(*) filter (where ow) as w
          from _u where pp is not null and ow is not null and bucket is not null
          group by 1, 2, 3, 4, 5) z
    group by 1, 2, 3, 4
  ) r
  where s.day = d and s.source = r.source and s.model = r.model and s.lead_bucket = r.bucket and s.win = r.win;

  insert into public.score_daily (day, source, model, lead_bucket, win, flips, flips_n, updated_at)
  select d, source, model, 'all', '1h', sum(ch)::int, count(*)::int, now()
  from (
    select source, model, stn, target_time,
           sum(case when prev is not null and fw is distinct from prev then 1 else 0 end) as ch
    from (
      select source, model, stn, target_time, fw,
             lag(fw) over (partition by source, model, stn, target_time order by issued_at) as prev
      from (
        select source, model, stn, target_time, issued_at,
               (coalesce(pp, 0) >= 50 or coalesce(p_mm, 0) >= 0.5) as fw
        from public.fc_snapshot
        where target_time >= t0 and target_time < t1 and target_time > issued_at
          and (pp is not null or p_mm is not null)
      ) a
    ) b
    group by source, model, stn, target_time
    having count(*) >= 2
  ) c
  group by source, model
  on conflict (day, source, model, lead_bucket, win)
  do update set flips = excluded.flips, flips_n = excluded.flips_n, updated_at = now();

  return jsonb_build_object('day', d, 'pairs', n_pairs, 'rows', n_rows);
end $$;
revoke all on function public.pc_score_day(date) from public, anon, authenticated;
grant execute on function public.pc_score_day(date) to service_role;

-- ───────────────────────────── 5) 날 단위 채점 (fc_daily × ASOS) ─────────────────────────────
-- 오후 칸의 마지막 시간(D+1 00시)은 다음 날 실측에 들어 있으므로 score 함수가 이틀 뒤에도 한 번 더 부른다(지우고 다시 씀).
create or replace function public.pc_score_day_daily(p_day date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d  date := coalesce(p_day, (now() at time zone 'Asia/Seoul')::date - 1);
  t0 timestamptz := (d::timestamp at time zone 'Asia/Seoul');
  tm timestamptz := (d::timestamp at time zone 'Asia/Seoul') + interval '12 hours';
  t1 timestamptz := ((d + 1)::timestamp at time zone 'Asia/Seoul');
  n_pairs int; n_rows int;
begin
  drop table if exists _do, _du;

  -- 실측: 라벨(그 시각까지 1시간) 오전 = (00, 12], 오후 = (12, 24], 기온 = (00, 24] 의 시간값
  create temp table _do on commit drop as
  select stn,
         sum(rn)   filter (where obs_time <= tm and not rn_missing) as rn_am,
         count(rn) filter (where obs_time <= tm and not rn_missing) as n_am,
         sum(rn)   filter (where obs_time >  tm and not rn_missing) as rn_pm,
         count(rn) filter (where obs_time >  tm and not rn_missing) as n_pm,
         max(t) as tmax, min(t) as tmin, count(t) as n_t
  from public.obs_asos
  where obs_time > t0 and obs_time <= t1
  group by stn;

  create temp table _du on commit drop as
  select f.source, f.model, f.stn, f.lead_d, w.win,
         w.pp::double precision as pp, w.p::double precision as p_mm, w.rn::double precision as rn,
         case when w.pp is null and w.p is null then null
              else (coalesce(w.pp, 0) >= 50 or coalesce(w.p, 0) >= 0.5) end as fw,
         case when w.rn is null then null else w.rn >= 0.1 end as ow,
         case when w.win = 'd24' and o.n_t >= 20 then f.tmax::double precision end as ftmax,
         case when w.win = 'd24' and o.n_t >= 20 then o.tmax::double precision end as otmax,
         case when w.win = 'd24' and o.n_t >= 20 then f.tmin::double precision end as ftmin,
         case when w.win = 'd24' and o.n_t >= 20 then o.tmin::double precision end as otmin
  from public.fc_daily f
  join _do o on o.stn = f.stn
  cross join lateral (values
    ('am',  f.pp_am,  f.p_am,  case when o.n_am = 12 then o.rn_am end),
    ('pm',  f.pp_pm,  f.p_pm,  case when o.n_pm = 12 then o.rn_pm end),
    ('d24', f.pp_day, f.p_day, case when o.n_am = 12 and o.n_pm = 12 then o.rn_am + o.rn_pm end)
  ) as w(win, pp, p, rn)
  where f.target_date = d and f.lead_d between 0 and 10;
  get diagnostics n_pairs = row_count;

  delete from public.score_daily where day = d and win in ('am', 'pm', 'd24');

  insert into public.score_daily (day, source, model, lead_bucket, win,
    hits, misses, false_alarms, correct_neg, brier_sum, brier_n,
    abs_err_sum, fc_sum, obs_sum, n_amount, mae_mm, bias_ratio, cat_hits,
    tmax_abs_err_sum, tmax_bias_sum, tmax_n, tmin_abs_err_sum, tmin_bias_sum, tmin_n, updated_at)
  select d, source, model, 'd' || lead_d, win,
    count(*) filter (where sc and fw and ow),
    count(*) filter (where sc and not fw and ow),
    count(*) filter (where sc and fw and not ow),
    count(*) filter (where sc and not fw and not ow),
    sum(power(least(pp, 100) / 100.0 - (case when ow then 1 else 0 end), 2)) filter (where sc and pp is not null),
    count(*) filter (where sc and pp is not null),
    sum(abs(p_mm - rn)) filter (where amt),
    sum(p_mm) filter (where amt),
    sum(rn) filter (where amt),
    count(*) filter (where amt),
    (sum(abs(p_mm - rn)) filter (where amt) / nullif(count(*) filter (where amt), 0))::real,
    (sum(p_mm) filter (where amt) / nullif(sum(rn) filter (where amt), 0))::real,
    count(*) filter (where amt and public.pc_mm_cat(p_mm) = public.pc_mm_cat(rn)),
    sum(abs(ftmax - otmax)) filter (where ftmax is not null and otmax is not null),
    sum(ftmax - otmax)      filter (where ftmax is not null and otmax is not null),
    count(*)                filter (where ftmax is not null and otmax is not null),
    sum(abs(ftmin - otmin)) filter (where ftmin is not null and otmin is not null),
    sum(ftmin - otmin)      filter (where ftmin is not null and otmin is not null),
    count(*)                filter (where ftmin is not null and otmin is not null),
    now()
  from (select u.*, (fw is not null and ow is not null) as sc,
               (fw is not null and ow is not null and (fw or ow) and p_mm is not null and rn is not null) as amt
        from _du u) z
  group by source, model, lead_d, win
  having count(*) filter (where sc) > 0
      or count(*) filter (where ftmax is not null and otmax is not null) > 0
      or count(*) filter (where ftmin is not null and otmin is not null) > 0;
  get diagnostics n_rows = row_count;

  update public.score_daily s set rel = r.rel
  from (
    select source, model, bucket, win, jsonb_object_agg(b::text, jsonb_build_array(n, w)) as rel
    from (select source, model, 'd' || lead_d as bucket, win, least(floor(pp / 10)::int, 9) as b,
                 count(*) as n, count(*) filter (where ow) as w
          from _du where pp is not null and ow is not null and fw is not null
          group by 1, 2, 3, 4, 5) z
    group by 1, 2, 3, 4
  ) r
  where s.day = d and s.source = r.source and s.model = r.model and s.lead_bucket = r.bucket and s.win = r.win;

  return jsonb_build_object('day', d, 'pairs', n_pairs, 'rows', n_rows);
end $$;
revoke all on function public.pc_score_day_daily(date) from public, anon, authenticated;
grant execute on function public.pc_score_day_daily(date) to service_role;

-- ───────────────────────────── 6) 가중치: 5묶음별 (sql/04 를 바꿈) ─────────────────────────────
-- weights.lead_bucket = 'h0-6' | 'd1' | 'd2-3' | 'd4-7' | 'd8-10'. 1시간 칸(72시간까지 시간 자료)만 쓰므로 실제로는 h0-6·d1·d2-3 이 채워진다.
-- 옛 구간 이름(0-5h, 5-24h …) 행은 아래 「3일 지난 행 정리」로 사라진다.
create or replace function public.pc_update_weights() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d30 date := (now() at time zone 'Asia/Seoul')::date - 30;
  min_days int := coalesce((select (value #>> '{}')::int from public.app_config where key = 'weights_min_days'), 14);
  min_wet  int := coalesce((select (value #>> '{}')::int from public.app_config where key = 'weights_min_wet_hours'), 200);
  n_days int; n_wet int; warm boolean; n_rows int;
begin
  select count(distinct day) into n_days from public.score_daily
   where day >= d30 and win = '1h' and public.pc_lead_group(lead_bucket) in ('h0-6', 'd1', 'd2-3', 'd4-7', 'd8-10');
  select count(*) into n_wet from public.obs_asos where obs_time >= now() - interval '30 days' and rn >= 0.1 and not rn_missing;
  warm := n_days < min_days or n_wet < min_wet;

  with a as (
    select source, model, public.pc_lead_group(lead_bucket) as lead_bucket,
           sum(hits) as h, sum(misses) as m, sum(false_alarms) as fa, sum(correct_neg) as cn,
           sum(abs_err_sum) as ae, sum(n_amount) as na, sum(fc_sum) as fs, sum(obs_sum) as os
    from public.score_daily
    where day >= d30 and win = '1h' and public.pc_lead_group(lead_bucket) in ('h0-6', 'd1', 'd2-3', 'd4-7', 'd8-10')
    group by 1, 2, 3
  ), b as (
    select *, h::double precision / nullif(h + m + fa, 0) as csi, ae / nullif(na, 0) as mae from a
  ), c as (
    select *,
           greatest(coalesce(csi, 0), 0.05) as wr,
           1.0 / (coalesce(mae, max(mae) over (partition by lead_bucket), 1.0) + 0.2) as wa,
           count(*) over (partition by lead_bucket) as k
    from b
  ), e as (
    select source, model, lead_bucket,
           case when warm then 1.0 / k else wr / sum(wr) over (partition by lead_bucket) end as w_rain,
           case when warm then 1.0 / k else wa / sum(wa) over (partition by lead_bucket) end as w_amount,
           case when warm then 1.0 else least(greatest(coalesce(fs / nullif(os, 0), 1.0), 0.3), 3.0) end as bias,
           csi, mae, (h + m + fa + cn) as n
    from c
  )
  insert into public.weights (source, model, lead_bucket, w_rain, w_amount, bias, csi, mae_mm, n, warmup, updated_at)
  select source, model, lead_bucket, w_rain, w_amount, bias, csi, mae, n, warm, now() from e
  on conflict (source, model, lead_bucket) do update set
    w_rain = excluded.w_rain, w_amount = excluded.w_amount, bias = excluded.bias, csi = excluded.csi,
    mae_mm = excluded.mae_mm, n = excluded.n, warmup = excluded.warmup, updated_at = excluded.updated_at;
  get diagnostics n_rows = row_count;

  delete from public.weights where updated_at < now() - interval '3 days';

  return jsonb_build_object('rows', n_rows, 'warmup', warm, 'days', n_days, 'wet_hours', n_wet,
                            'min_days', min_days, 'min_wet_hours', min_wet);
end $$;
revoke all on function public.pc_update_weights() from public, anon, authenticated;
grant execute on function public.pc_update_weights() to service_role;

-- ───────────────────────────── 7) 화면용 정확도 표 (최근 30일, 앱 관리자 화면이 읽음) ─────────────────────────────
-- weights 처럼 집계 숫자만 있어 익명 읽기 허용(지점·시각·원자료 없음). 원본 score_daily 는 계속 닫혀 있음.
-- 한 묶음마다 lead_bucket='*'(묶음 합계) 행 + 1일(또는 1시간) 단위 행.
create table if not exists public.accuracy_tier (
  source       text not null,
  model        text not null,
  lead_group   text not null,               -- 'h0-6' | 'd1' | 'd2-3' | 'd4-7' | 'd8-10' | 'prev-evening'
  lead_bucket  text not null,               -- '*' 또는 'h1'…'h6', 'd0'…'d10', 'prev-evening'
  win          text not null,               -- '1h' | '3h' | 'day' | 'am' | 'pm' | 'd24'
  days         int not null default 0,
  n            int not null default 0,      -- 비 여부 채점 칸 수
  hits int not null default 0, misses int not null default 0, false_alarms int not null default 0, correct_neg int not null default 0,
  pod real, far real, csi real, brier real,
  mae_mm real, bias_ratio real, t_mae real,
  tmax_mae real, tmax_bias real, tmax_n int not null default 0,
  tmin_mae real, tmin_bias real, tmin_n int not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (source, model, lead_group, lead_bucket, win)
);
alter table public.accuracy_tier enable row level security;
drop policy if exists accuracy_tier_read on public.accuracy_tier;
create policy accuracy_tier_read on public.accuracy_tier for select to anon, authenticated using (true);
grant select on public.accuracy_tier to anon, authenticated;
grant select, insert, update, delete on public.accuracy_tier to service_role;

create or replace function public.pc_update_accuracy() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d30 date := (now() at time zone 'Asia/Seoul')::date - 30; n_rows int;
begin
  delete from public.accuracy_tier where true;
  with s as (
    select *, public.pc_lead_group(lead_bucket) as grp
    from public.score_daily
    where day >= d30 and lead_bucket <> 'all'
  ), x as (
    select source, model, grp, lead_bucket as lb, win, day, hits, misses, false_alarms, correct_neg, brier_sum, brier_n,
           abs_err_sum, n_amount, fc_sum, obs_sum, t_abs_err_sum, t_n,
           tmax_abs_err_sum, tmax_bias_sum, tmax_n, tmin_abs_err_sum, tmin_bias_sum, tmin_n
    from s where grp is not null
    union all
    select source, model, grp, '*', win, day, hits, misses, false_alarms, correct_neg, brier_sum, brier_n,
           abs_err_sum, n_amount, fc_sum, obs_sum, t_abs_err_sum, t_n,
           tmax_abs_err_sum, tmax_bias_sum, tmax_n, tmin_abs_err_sum, tmin_bias_sum, tmin_n
    from s where grp is not null and grp <> 'prev-evening'
  )
  insert into public.accuracy_tier (source, model, lead_group, lead_bucket, win, days, n,
    hits, misses, false_alarms, correct_neg, pod, far, csi, brier, mae_mm, bias_ratio, t_mae,
    tmax_mae, tmax_bias, tmax_n, tmin_mae, tmin_bias, tmin_n, updated_at)
  select source, model, grp, lb, win, count(distinct day),
    sum(hits + misses + false_alarms + correct_neg),
    sum(hits), sum(misses), sum(false_alarms), sum(correct_neg),
    (sum(hits)::double precision / nullif(sum(hits) + sum(misses), 0))::real,
    (sum(false_alarms)::double precision / nullif(sum(hits) + sum(false_alarms), 0))::real,
    (sum(hits)::double precision / nullif(sum(hits) + sum(misses) + sum(false_alarms), 0))::real,
    (sum(brier_sum) / nullif(sum(brier_n), 0))::real,
    (sum(abs_err_sum) / nullif(sum(n_amount), 0))::real,
    (sum(fc_sum) / nullif(sum(obs_sum), 0))::real,
    (sum(t_abs_err_sum) / nullif(sum(t_n), 0))::real,
    (sum(tmax_abs_err_sum) / nullif(sum(tmax_n), 0))::real, (sum(tmax_bias_sum) / nullif(sum(tmax_n), 0))::real, coalesce(sum(tmax_n), 0),
    (sum(tmin_abs_err_sum) / nullif(sum(tmin_n), 0))::real, (sum(tmin_bias_sum) / nullif(sum(tmin_n), 0))::real, coalesce(sum(tmin_n), 0),
    now()
  from x
  group by source, model, grp, lb, win;
  get diagnostics n_rows = row_count;
  return jsonb_build_object('rows', n_rows);
end $$;
revoke all on function public.pc_update_accuracy() from public, anon, authenticated;
grant execute on function public.pc_update_accuracy() to service_role;

-- 관리자 점검용 보기(만든 사람 권한 아님 — 원본처럼 닫힘)
create or replace view public.score_tier_30d with (security_invoker = true) as
select source, model, public.pc_lead_group(lead_bucket) as lead_group, lead_bucket, win,
       count(distinct day) as days, sum(hits) as hits, sum(misses) as misses, sum(false_alarms) as false_alarms, sum(correct_neg) as correct_neg,
       round((sum(hits)::numeric / nullif(sum(hits) + sum(misses) + sum(false_alarms), 0)), 3) as csi,
       round((sum(brier_sum) / nullif(sum(brier_n), 0))::numeric, 4) as brier,
       round((sum(tmax_abs_err_sum) / nullif(sum(tmax_n), 0))::numeric, 2) as tmax_mae,
       round((sum(tmin_abs_err_sum) / nullif(sum(tmin_n), 0))::numeric, 2) as tmin_mae
from public.score_daily
where day >= (now() at time zone 'Asia/Seoul')::date - 30 and lead_bucket <> 'all'
group by 1, 2, 3, 4, 5;

-- ───────────────────────────── 8) 스위치 · 정기 실행 ─────────────────────────────
insert into public.app_config(key, value) values ('kma_mid', 'false') on conflict (key) do nothing; -- 앱 「기상청 중기」 선택 (활용신청·kma 배포 뒤 true)

do $$ begin
  create extension if not exists pg_cron;
  -- 기상청 중기예보: 06:40 · 18:40 KST = 21:40 · 09:40 UTC
  perform cron.schedule('polychrome-collect-mid', '40 9,21 * * *', $c$ select public.pc_invoke('collect', '?job=mid') $c$);
  -- 날 단위 예보 보관 기간(예보 스냅샷과 같은 값)
  perform cron.schedule('polychrome-fc-daily-clean', '55 18 * * *', $c$
    delete from public.fc_daily where target_date < (now() at time zone 'Asia/Seoul')::date - make_interval(days =>
      coalesce((select (value #>> '{}')::int from public.app_config where key = 'fc_retention_days'), 14))
  $c$);
exception when others then raise notice 'cron 예약 생략: %', sqlerrm; end $$;
