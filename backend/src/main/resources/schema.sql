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

-- 旧区间按原文顺序存放，标注位置始终相对全文。多段终版保留原件，未定稿副本须重新确认范围。
update proposition_adjudication
set legacy_work = case when jsonb_array_length(work->'ranges') > 1 then work end,
    work = (work - 'ranges') || jsonb_build_object(
        'range', jsonb_build_object(
            'start', work->'ranges'->0->'start',
            'end', work->'ranges'->-1->'end'
        ),
        'rangeConfirmed', case when finalized_at is null and jsonb_array_length(work->'ranges') > 1
            then false else (work->>'rangeConfirmed')::boolean end
    ),
    version = version + case when finalized_at is null and jsonb_array_length(work->'ranges') > 1 then 1 else 0 end
where jsonb_array_length(work->'ranges') > 0;
