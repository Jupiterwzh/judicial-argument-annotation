create table if not exists demo_task (
    id text primary key,
    stage_open boolean not null default true,
    guide_version text not null,
    label_version text not null,
    revision bigint not null default 0
);

create table if not exists document (
    id text primary key,
    task_id text not null references demo_task,
    title text not null,
    body text not null,
    body_version text not null,
    excluded boolean not null default false
);

create table if not exists assignment (
    document_id text references document,
    actor text,
    assigned boolean not null default true,
    generation bigint not null default 1,
    version bigint not null default 0,
    submitted boolean not null default false,
    range_start integer not null,
    range_end integer not null,
    items jsonb not null default '[]',
    primary key (document_id, actor)
);

create table if not exists receipt (
    actor text,
    request_key text,
    digest text not null,
    result jsonb not null,
    primary key (actor, request_key)
);

create table if not exists relation_basis (
    document_id text primary key references document,
    version text not null,
    range_start integer not null,
    range_end integer not null,
    items jsonb not null
);

alter table assignment add column if not exists relation_rows jsonb not null default '[]';
alter table assignment add column if not exists next_number integer not null default 1;

create table if not exists proposition_adjudication (
    document_id text primary key references document,
    submissions jsonb not null,
    actor text,
    generation bigint not null default 1,
    version bigint not null default 0,
    work jsonb not null,
    finalized_at timestamptz,
    finalized_by text,
    check (finalized_by is null or finalized_at is not null)
);

alter table proposition_adjudication add column if not exists legacy_work jsonb;
alter table proposition_adjudication add column if not exists legacy_version bigint;

-- 旧区间按原文顺序存放，标注位置始终相对全文。
update proposition_adjudication
set legacy_work = case when jsonb_array_length(work->'ranges') > 1 then work end,
    work = (work - 'ranges') || jsonb_build_object(
        'range', jsonb_build_object(
            'start', work->'ranges'->0->'start',
            'end', work->'ranges'->-1->'end'
        )
    ),
    version = version + case when finalized_at is null and jsonb_array_length(work->'ranges') > 1 then 1 else 0 end
where jsonb_array_length(work->'ranges') > 0;

-- 旧草稿曾允许越界。仅向外扩展到覆盖已有条目，保留原副本和全文坐标。
with bounds as (
    select a.document_id, min((item->>'start')::int) as lo, max((item->>'end')::int) as hi
    from proposition_adjudication a cross join lateral jsonb_array_elements(a.work->'items') item
    where a.finalized_at is null and a.work->'rangeConfirmed' is not null
    group by a.document_id
)
update proposition_adjudication a
set legacy_work = coalesce(a.legacy_work, a.work),
    work = jsonb_set(a.work, '{range}', jsonb_build_object(
        'start', least((a.work->'range'->>'start')::int, bounds.lo),
        'end', greatest((a.work->'range'->>'end')::int, bounds.hi))),
    version = a.version + 1
from bounds
where bounds.document_id = a.document_id
  and (bounds.lo < (a.work->'range'->>'start')::int or bounds.hi > (a.work->'range'->>'end')::int);

update proposition_adjudication set work=work-'rangeConfirmed' where work->'rangeConfirmed' is not null;
update proposition_adjudication set legacy_version=version where legacy_work is not null and legacy_version is null;
