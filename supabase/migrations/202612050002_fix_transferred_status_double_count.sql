-- The 'transferred' status added in 202612050001 was only excluded from batch_fee_roster's
-- withdrawn filter. Every other place that summed "currently enrolled" fee/seats by checking
-- status <> 'withdrawn' was missed, so a moved student's old (transferred) enrolment was still
-- being added on top of their new (active) one: batch headcounts were inflated by one per move,
-- and a student's net fee (when no fee-account override is set) was double-counted.
-- Fix: everywhere that aggregated "currently enrolled" rows, also exclude 'transferred'.
-- batch_fee_roster itself is untouched: showing the transferred row in its old batch, labelled
-- as transferred, is the intended history view.

create or replace function public.batch_overview(
  p_month date default null, p_mode text default null, p_course uuid default null)
returns table (
  batch_id uuid, name text, code text, delivery_mode text, status text, start_date date, end_date date,
  course_id uuid, course_name text, capacity integer, enrolled integer, seats_left integer, trainer_names text,
  net_fee_total numeric, collected numeric, outstanding numeric)
language sql stable security invoker set search_path = public as $$
  with adm as (select public.is_school_admin() as ok),
  pay as (
    select i.enrollment_id, sum(case when p.entry_type = 'payment' then p.amount else -p.amount end) as paid
      from public.student_invoices i join public.student_payments p on p.invoice_id = i.id
     where i.enrollment_id is not null and i.status <> 'void' group by i.enrollment_id),
  fee as (
    select e.batch_id, count(*) as n, sum(e.agreed_fee - e.discount_amount) as net, sum(coalesce(pay.paid, 0)) as paid,
           sum(greatest(e.agreed_fee - e.discount_amount - coalesce(pay.paid, 0), 0)) as owed
      from public.enrollments e left join pay on pay.enrollment_id = e.id
     where e.status not in ('withdrawn', 'transferred') group by e.batch_id),
  tr as (
    select bt.batch_id, string_agg(coalesce(nullif(p.full_name, ''), p.email), ', ' order by p.full_name) as names
      from public.batch_trainers bt join public.profiles p on p.id = bt.trainer_id group by bt.batch_id)
  select b.id, b.name, b.code, b.delivery_mode, b.status, b.start_date, b.end_date, b.course_id, c.name, b.capacity,
         coalesce(fee.n, 0)::int,
         case when b.capacity is null then null else greatest(b.capacity - coalesce(fee.n, 0), 0)::int end,
         tr.names,
         case when adm.ok then coalesce(fee.net, 0) end,
         case when adm.ok then coalesce(fee.paid, 0) end,
         case when adm.ok then coalesce(fee.owed, 0) end
    from public.school_batches b
    cross join adm
    left join public.school_courses c on c.id = b.course_id
    left join fee on fee.batch_id = b.id
    left join tr on tr.batch_id = b.id
   where (p_month is null or date_trunc('month', b.start_date) = date_trunc('month', p_month::timestamp))
     and (p_mode is null or b.delivery_mode = p_mode)
     and (p_course is null or b.course_id = p_course)
   order by b.start_date desc nulls last, b.name
$$;

create or replace function public.student_net_fee(p_student uuid) returns numeric
language sql stable security invoker set search_path = public as $$
  select case when coalesce(a.total_fee, 0) > 0 then a.total_fee - a.discount_amount
              else coalesce((select sum(e.agreed_fee - e.discount_amount) from public.enrollments e
                              where e.student_id = p_student and e.status not in ('withdrawn', 'transferred')), 0) end
    from (select 1) x left join public.student_fee_accounts a on a.student_id = p_student
$$;

create or replace function public.student_fee_overview(p_search text default null, p_status text default null)
returns table (student_id uuid, student_code text, full_name text, phone text, student_status text, admission_date date, batches text,
  total_fee numeric, discount numeric, net_fee numeric, invoiced numeric, paid numeric, pending numeric, fee_status text,
  next_due date, last_payment_at timestamptz, installments integer)
language sql stable security invoker set search_path = public as $$
  with adm as (select public.is_school_admin() as ok),
  enr as (select e.student_id, sum(e.agreed_fee - e.discount_amount) as net,
                 string_agg(distinct b.name || ' (' || initcap(b.delivery_mode) || ')', ', ') as batches
            from public.enrollments e join public.school_batches b on b.id = e.batch_id
           where e.status not in ('withdrawn', 'transferred') group by e.student_id),
  inv as (select student_id, sum(total_amount) as invoiced, count(*) as n,
                 min(due_date) filter (where status in ('unpaid', 'partially_paid')) as next_due
            from public.student_invoices where status <> 'void' group by student_id),
  pay as (select i.student_id, sum(case when p.entry_type = 'payment' then p.amount else -p.amount end) as paid,
                 max(p.payment_date) filter (where p.entry_type = 'payment') as last_pay
            from public.student_invoices i join public.student_payments p on p.invoice_id = i.id
           where i.status <> 'void' group by i.student_id),
  base as (
    select s.id, s.student_code, s.full_name, s.phone, s.status, s.admission_date, enr.batches,
           coalesce(a.total_fee, 0) as tf, coalesce(a.discount_amount, 0) as dc,
           case when coalesce(a.total_fee, 0) > 0 then a.total_fee - a.discount_amount else coalesce(enr.net, 0) end as net,
           coalesce(inv.invoiced, 0) as invoiced, coalesce(pay.paid, 0) as paid, inv.next_due, pay.last_pay, coalesce(inv.n, 0) as n
      from public.students s
      left join public.student_fee_accounts a on a.student_id = s.id
      left join enr on enr.student_id = s.id left join inv on inv.student_id = s.id left join pay on pay.student_id = s.id
     where (p_status is null or p_status = '' or s.status = p_status)
       and (p_search is null or p_search = ''
            or strpos(lower(s.full_name), lower(p_search)) > 0 or strpos(lower(coalesce(s.student_code, '')), lower(p_search)) > 0
            or strpos(coalesce(s.phone, ''), p_search) > 0))
  select b.id, b.student_code, b.full_name, b.phone, b.status, b.admission_date, b.batches,
         case when adm.ok then b.tf end, case when adm.ok then b.dc end, case when adm.ok then b.net end,
         case when adm.ok then b.invoiced end, case when adm.ok then b.paid end,
         case when adm.ok then greatest(b.net - b.paid, 0) end,
         case when not adm.ok then null when b.net <= 0 then 'no_fee' when b.paid >= b.net then 'paid'
              when b.paid > 0 then 'partial' else 'unpaid' end,
         case when adm.ok then b.next_due end, case when adm.ok then b.last_pay end, b.n::int
    from base b cross join adm order by b.full_name
$$;

create or replace function public.set_student_fee(p_student uuid, p_total numeric, p_discount numeric default 0, p_notes text default null)
returns void language plpgsql security invoker set search_path = public as $$
declare v_paid numeric; v_effective numeric; v_disc numeric := coalesce(p_discount, 0);
begin
  if not public.is_school_admin() then raise exception 'Only Admin can change fees' using errcode = '42501'; end if;
  if p_total is null or p_total < 0 or v_disc < 0 or v_disc > p_total then
    raise exception 'Total fee must be 0 or more, and the discount cannot exceed it' using errcode = '22023';
  end if;
  select coalesce(sum(case when p.entry_type = 'payment' then p.amount else -p.amount end), 0) into v_paid
    from public.student_payments p join public.student_invoices i on i.id = p.invoice_id where i.student_id = p_student and i.status <> 'void';
  v_effective := case when p_total > 0 then p_total - v_disc
                      else coalesce((select sum(e.agreed_fee - e.discount_amount) from public.enrollments e
                                      where e.student_id = p_student and e.status not in ('withdrawn', 'transferred')), 0) end;
  if v_effective < v_paid then
    raise exception 'The net fee cannot be lower than the amount already paid (%)', v_paid using errcode = '22023';
  end if;
  insert into public.student_fee_accounts(student_id, total_fee, discount_amount, notes, created_by)
  values (p_student, p_total, v_disc, nullif(trim(p_notes), ''), auth.uid())
  on conflict (student_id) do update set total_fee = excluded.total_fee, discount_amount = excluded.discount_amount, notes = excluded.notes;
end $$;
