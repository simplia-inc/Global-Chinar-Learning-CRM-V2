-- Adds fees.total_fee to dashboard_overview(): the true total expected fee across every student
-- (their fee-account override if set, else the sum of their currently-active/completed enrolments'
-- net fee -- via the existing student_net_fee(), so it's guaranteed consistent with every other
-- fee figure in the app, including the transferred-enrolment exclusion already fixed there).
-- This is computed from agreed fees, not from invoices, so it is correct even for a student who has
-- no invoice yet (invoices are only raised lazily, on first payment).
create or replace function public.dashboard_overview()
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare
  v_tz constant text := 'Asia/Kolkata';
  v_start timestamptz := date_trunc('day', now() at time zone v_tz) at time zone v_tz;
  v_end timestamptz := (date_trunc('day', now() at time zone v_tz) + interval '1 day') at time zone v_tz;
  v_month timestamptz := date_trunc('month', now() at time zone v_tz) at time zone v_tz;
  v_admin boolean := public.is_school_admin();
  v jsonb;
begin
  v := jsonb_build_object(
    'role', public.current_app_role(),
    'leads', (select jsonb_build_object('total', count(*), 'new', count(*) filter (where status = 'new'),
        'contacted', count(*) filter (where status = 'contacted'), 'follow_up', count(*) filter (where status = 'follow_up'),
        'qualified', count(*) filter (where status = 'qualified'), 'converted', count(*) filter (where status = 'converted'),
        'lost', count(*) filter (where status = 'lost')) from public.leads),
    'followups', (select jsonb_build_object(
        'due_today', count(*) filter (where status = 'pending' and scheduled_at >= v_start and scheduled_at < v_end),
        'overdue', count(*) filter (where status = 'pending' and scheduled_at < v_start)) from public.follow_ups),
    'students', (select jsonb_build_object('total', count(*), 'active', count(*) filter (where status = 'active')) from public.students),
    'courses_active', (select count(*) from public.school_courses where is_active),
    'batches_active', (select count(*) from public.school_batches where status = 'ongoing'),
    'classes_today', (select count(*) from public.class_sessions where starts_at >= v_start and starts_at < v_end and status <> 'cancelled'),
    'attendance_today', (select jsonb_build_object('present', count(*) filter (where a.status = 'present'),
        'late', count(*) filter (where a.status = 'late'), 'absent', count(*) filter (where a.status = 'absent'),
        'excused', count(*) filter (where a.status = 'excused'), 'marked', count(*))
        from public.attendance a join public.class_sessions s on s.id = a.session_id
        where s.starts_at >= v_start and s.starts_at < v_end),
    'admissions_30d', (select count(*) from public.students where admission_date >= (now() at time zone v_tz)::date - 30),
    'recent_leads', coalesce((select jsonb_agg(t) from (
        select l.id, l.full_name, l.phone, l.email, l.interested_course, l.source, l.status, l.priority, l.created_at,
               p.full_name as assigned_name
          from public.leads l left join public.profiles p on p.id = l.assigned_to
         order by l.created_at desc limit 6) t), '[]'::jsonb),
    'upcoming_followups', coalesce((select jsonb_agg(t) from (
        select f.id, f.lead_id, l.full_name as lead_name, f.scheduled_at, f.follow_up_type,
               (f.scheduled_at < v_start) as is_overdue
          from public.follow_ups f join public.leads l on l.id = f.lead_id
         where f.status = 'pending' order by f.scheduled_at asc limit 6) t), '[]'::jsonb),
    'recent_admissions', coalesce((select jsonb_agg(t) from (
        select s.id, s.full_name, s.student_code, s.admission_date, s.status,
               (select c.name from public.enrollments e join public.school_batches b on b.id = e.batch_id
                  join public.school_courses c on c.id = b.course_id
                 where e.student_id = s.id order by e.enrolled_at desc limit 1) as course_name
          from public.students s order by s.admission_date desc, s.created_at desc limit 5) t), '[]'::jsonb),
    'upcoming_classes', coalesce((select jsonb_agg(t) from (
        select s.id, s.title, s.starts_at, s.ends_at, b.name as batch_name, p.full_name as trainer_name
          from public.class_sessions s join public.school_batches b on b.id = s.batch_id
          left join public.profiles p on p.id = s.trainer_id
         where s.status = 'scheduled' and s.ends_at >= now() order by s.starts_at asc limit 5) t), '[]'::jsonb),
    'lead_sources', coalesce((select jsonb_agg(t) from (
        select coalesce(nullif(trim(source), ''), 'Unknown') as source, count(*) as count
          from public.leads group by 1 order by 2 desc limit 8) t), '[]'::jsonb)
  );

  if v_admin then
    v := v || jsonb_build_object(
      'fees', jsonb_build_object(
        'total_fee', coalesce((select sum(public.student_net_fee(s.id)) from public.students s), 0),
        'collected_total', coalesce((select sum(case when entry_type = 'payment' then amount else -amount end) from public.student_payments), 0),
        'collected_month', coalesce((select sum(case when entry_type = 'payment' then amount else -amount end) from public.student_payments where payment_date >= v_month), 0),
        'outstanding', coalesce((select sum(greatest(i.total_amount - coalesce(pd.paid, 0), 0))
            from public.student_invoices i
            left join (select invoice_id, sum(case when entry_type = 'payment' then amount else -amount end) paid
                         from public.student_payments group by invoice_id) pd on pd.invoice_id = i.id
           where i.status <> 'void'), 0)),
      'recent_payments', coalesce((select jsonb_agg(t) from (
          select pay.id, pay.amount, pay.entry_type, pay.method, pay.payment_date, s.full_name as student_name, i.invoice_number
            from public.student_payments pay join public.students s on s.id = pay.student_id
            join public.student_invoices i on i.id = pay.invoice_id
           order by pay.payment_date desc limit 5) t), '[]'::jsonb),
      'employee_performance', coalesce((select jsonb_agg(t) from (
          select p.id, p.full_name, count(l.id) as total,
                 count(*) filter (where l.status = 'converted') as converted,
                 count(*) filter (where l.status in ('new', 'contacted', 'follow_up', 'qualified')) as open,
                 (select count(*) from public.follow_ups f where f.employee_id = p.id and f.status = 'pending' and f.scheduled_at < v_start) as overdue_followups
            from public.leads l join public.profiles p on p.id = l.assigned_to
           group by p.id, p.full_name order by count(l.id) desc limit 8) t), '[]'::jsonb));
  end if;
  return v;
end $function$;
