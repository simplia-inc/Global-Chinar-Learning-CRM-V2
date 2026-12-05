-- Move a student from one batch to another, with a full audit trail.
-- Additive. Does not touch existing tables except enrollments.status, which gains one new value.

-- 'transferred' marks the old enrolment row when a student is moved out of it,
-- distinct from 'withdrawn' (left the course entirely) and 'completed'.
alter table public.enrollments drop constraint if exists enrollments_status_check;
alter table public.enrollments add constraint enrollments_status_check
  check (status in ('active', 'completed', 'withdrawn', 'transferred'));

create table if not exists public.batch_transfers (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete restrict,
  from_enrollment_id uuid references public.enrollments(id) on delete set null,
  from_batch_id uuid references public.school_batches(id) on delete set null,
  to_enrollment_id uuid not null references public.enrollments(id) on delete restrict,
  to_batch_id uuid not null references public.school_batches(id) on delete restrict,
  reason text,
  moved_by uuid references public.profiles(id) on delete set null,
  moved_at timestamptz not null default now()
);

create index if not exists batch_transfers_student_idx on public.batch_transfers(student_id);
create index if not exists batch_transfers_to_batch_idx on public.batch_transfers(to_batch_id);
create index if not exists batch_transfers_from_batch_idx on public.batch_transfers(from_batch_id);

alter table public.batch_transfers enable row level security;

drop policy if exists batch_transfers_admin_all on public.batch_transfers;
create policy batch_transfers_admin_all on public.batch_transfers for all to authenticated
using (public.is_school_admin()) with check (public.is_school_admin());

grant select, insert on public.batch_transfers to authenticated;

drop trigger if exists audit_log on public.batch_transfers;
create trigger audit_log after insert on public.batch_transfers
for each row execute function public.log_audit_event();

-- Move a student's active enrolment to a different batch.
-- Keeps the old enrolment row (status -> 'transferred') so attendance, invoices and
-- payments already tied to it stay exactly where they are; only future activity
-- (attendance, schedule) follows the student into the new batch.
create or replace function public.move_student_batch(p_enrollment uuid, p_new_batch uuid, p_reason text default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  e record;
  v_existing record;
  v_capacity int;
  v_filled int;
  v_new_enr uuid;
begin
  if not public.is_school_admin() then
    raise exception 'Only Admin can move a student between batches' using errcode = '42501';
  end if;

  select * into e from public.enrollments where id = p_enrollment;
  if not found then
    raise exception 'Enrolment not found' using errcode = 'P0002';
  end if;
  if e.status <> 'active' then
    raise exception 'Only an active enrolment can be moved' using errcode = '22023';
  end if;
  if e.batch_id = p_new_batch then
    raise exception 'The student is already in that batch' using errcode = '22023';
  end if;

  if not exists (select 1 from public.school_batches where id = p_new_batch and status <> 'cancelled') then
    raise exception 'The target batch is cancelled or does not exist' using errcode = '22023';
  end if;

  select capacity into v_capacity from public.school_batches where id = p_new_batch;
  if v_capacity is not null then
    select count(*) into v_filled from public.enrollments where batch_id = p_new_batch and status = 'active';
    if v_filled >= v_capacity then
      raise exception 'The target batch is full (% of % seats taken)', v_filled, v_capacity using errcode = '22023';
    end if;
  end if;

  -- If the student was previously in the target batch (and later withdrew/transferred out),
  -- reuse that row instead of inserting a second one, since (student_id, batch_id) is unique.
  select * into v_existing from public.enrollments where student_id = e.student_id and batch_id = p_new_batch;
  if found then
    update public.enrollments
       set status = 'active', agreed_fee = e.agreed_fee, discount_amount = e.discount_amount, enrolled_at = now()
     where id = v_existing.id
     returning id into v_new_enr;
  else
    insert into public.enrollments(student_id, batch_id, agreed_fee, discount_amount, created_by)
    values (e.student_id, p_new_batch, e.agreed_fee, e.discount_amount, auth.uid())
    returning id into v_new_enr;
  end if;

  update public.enrollments set status = 'transferred' where id = e.id;

  insert into public.batch_transfers(student_id, from_enrollment_id, from_batch_id, to_enrollment_id, to_batch_id, reason, moved_by)
  values (e.student_id, e.id, e.batch_id, v_new_enr, p_new_batch, nullif(trim(p_reason), ''), auth.uid());

  return v_new_enr;
end $$;

-- A student's full batch-transfer history, newest first.
create or replace function public.student_batch_history(p_student uuid)
returns table (
  transfer_id uuid, moved_at timestamptz, from_batch_name text, to_batch_name text,
  reason text, moved_by_name text
)
language sql stable security invoker set search_path = public as $$
  select t.id, t.moved_at, fb.name, tb.name, t.reason, p.full_name
    from public.batch_transfers t
    left join public.school_batches fb on fb.id = t.from_batch_id
    join public.school_batches tb on tb.id = t.to_batch_id
    left join public.profiles p on p.id = t.moved_by
   where t.student_id = p_student
   order by t.moved_at desc
$$;

revoke all on function public.move_student_batch(uuid, uuid, text), public.student_batch_history(uuid) from public, anon;
grant execute on function public.move_student_batch(uuid, uuid, text), public.student_batch_history(uuid) to authenticated;
