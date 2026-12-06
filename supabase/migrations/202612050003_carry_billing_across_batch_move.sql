-- move_student_batch copied the fee (agreed_fee/discount) onto the new enrolment but left its
-- invoices and payments attached to the old, now-transferred enrolment. Two consequences:
--  1. The new enrolment's roster row showed 0 paid / full fee outstanding, hiding money already paid.
--  2. record_enrollment_payment(), finding no open invoice on the new enrolment, auto-raised a brand
--     new invoice for the FULL fee, ignoring the balance already settled.
-- Fix: the move now carries the open billing relationship itself (invoices + their payment history)
-- to the new enrolment, so the student's true remaining balance follows them. The old enrolment's
-- own fee is zeroed since it no longer represents any live balance; it stays purely as a historical
-- marker (reason, dates) via batch_transfers and student_batch_history.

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

  -- Carry the open billing relationship forward: same invoices, same payment history, now billed
  -- against the new enrolment. This is what makes "already paid" follow the student, not the batch.
  update public.student_invoices set enrollment_id = v_new_enr
   where enrollment_id = e.id and status <> 'void';

  -- The old enrolment no longer represents any live balance; zero its fee so its row reads as
  -- history (no_fee), not as a second, stale "still owes the full amount" line.
  update public.enrollments set status = 'transferred', agreed_fee = 0, discount_amount = 0 where id = e.id;

  insert into public.batch_transfers(student_id, from_enrollment_id, from_batch_id, to_enrollment_id, to_batch_id, reason, moved_by)
  values (e.student_id, e.id, e.batch_id, v_new_enr, p_new_batch, nullif(trim(p_reason), ''), auth.uid());

  return v_new_enr;
end $$;
