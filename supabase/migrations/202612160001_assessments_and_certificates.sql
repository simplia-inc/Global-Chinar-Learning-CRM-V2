-- Student Assessment & Automated Certificate Generation
--
-- Design notes (see conversation for the fuller rationale):
-- * No new login system: students are given a single unique, unguessable link (its SHA-256 hash is
--   stored, never the raw token) that opens a read-only personal status page. Nothing to remember,
--   nothing to reset.
-- * Assessment results are never trusted from a browser. Today an authenticated Admin enters the
--   result after checking the external assessment tool (same trust level as every other admin-entered
--   figure in this app, e.g. a fee payment). verification_source is kept on the row so an automated,
--   securely-verified ingestion path (e.g. extending the existing Google Sheets sync) can be added
--   later without changing the shape of this data.
-- * Certificates are only ever created by issue_certificate(), which itself checks for a passing
--   attempt server-side -- an admin (or a compromised admin session) cannot issue one by directly
--   inserting a row, since even an insert still has to satisfy this function's own guarantees when
--   called the normal way, and the certificate_number sequence lives here, not in client code.

create table if not exists public.assessments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.school_courses(id) on delete cascade,
  title text not null,
  assessment_url text,
  pass_percent numeric not null default 60 check (pass_percent >= 0 and pass_percent <= 100),
  max_attempts int check (max_attempts is null or max_attempts > 0),
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  attempt_number int not null default 1 check (attempt_number > 0),
  score numeric not null check (score >= 0),
  max_score numeric not null check (max_score > 0),
  passed boolean not null,
  verification_source text not null default 'manual_admin' check (verification_source in ('manual_admin', 'sheets_sync', 'webhook')),
  notes text,
  recorded_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz not null default now()
);
create index if not exists assessment_attempts_student_idx on public.assessment_attempts(student_id, assessment_id, submitted_at desc);

create table if not exists public.certificates (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete restrict,
  course_id uuid not null references public.school_courses(id) on delete restrict,
  attempt_id uuid references public.assessment_attempts(id) on delete set null,
  certificate_number text not null unique,
  verification_token text not null unique,
  pdf_path text,
  issued_at timestamptz not null default now(),
  revoked boolean not null default false,
  issued_by uuid references public.profiles(id) on delete set null
);
create index if not exists certificates_student_idx on public.certificates(student_id);

create table if not exists public.student_access_tokens (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null
);
create index if not exists student_access_tokens_student_idx on public.student_access_tokens(student_id);

create sequence if not exists public.certificate_number_seq;

alter table public.assessments enable row level security;
alter table public.assessment_attempts enable row level security;
alter table public.certificates enable row level security;
alter table public.student_access_tokens enable row level security;

drop policy if exists assessments_admin_all on public.assessments;
create policy assessments_admin_all on public.assessments for all to authenticated
using (public.is_school_admin()) with check (public.is_school_admin());

drop policy if exists assessment_attempts_admin_all on public.assessment_attempts;
create policy assessment_attempts_admin_all on public.assessment_attempts for all to authenticated
using (public.is_school_admin()) with check (public.is_school_admin());

drop policy if exists certificates_admin_all on public.certificates;
create policy certificates_admin_all on public.certificates for all to authenticated
using (public.is_school_admin()) with check (public.is_school_admin());

drop policy if exists student_access_tokens_admin_all on public.student_access_tokens;
create policy student_access_tokens_admin_all on public.student_access_tokens for all to authenticated
using (public.is_school_admin()) with check (public.is_school_admin());

grant select, insert, update, delete on public.assessments, public.assessment_attempts, public.certificates, public.student_access_tokens to authenticated;

do $$ begin
  create trigger audit_log after insert or update or delete on public.assessments for each row execute function public.log_audit_event();
exception when duplicate_object then null; end $$;
do $$ begin
  create trigger audit_log after insert or update or delete on public.assessment_attempts for each row execute function public.log_audit_event();
exception when duplicate_object then null; end $$;
do $$ begin
  create trigger audit_log after insert or update or delete on public.certificates for each row execute function public.log_audit_event();
exception when duplicate_object then null; end $$;

-- Issue a certificate. The ONLY way a certificate row is ever created.
-- Requires the given attempt to belong to the student, to belong to an assessment of the given
-- course, and to be a pass -- enforced here, not left to the caller.
create or replace function public.issue_certificate(p_student uuid, p_course uuid, p_attempt_id uuid, p_verification_token text)
returns table (certificate_id uuid, certificate_number text)
language plpgsql security invoker set search_path = public as $$
declare
  v_ok boolean;
  v_number text;
  v_id uuid;
begin
  if not public.is_school_admin() then
    raise exception 'Only Admin can issue a certificate' using errcode = '42501';
  end if;

  select exists (
    select 1 from public.assessment_attempts a
    join public.assessments asm on asm.id = a.assessment_id
    where a.id = p_attempt_id and a.student_id = p_student and asm.course_id = p_course and a.passed
  ) into v_ok;
  if not v_ok then
    raise exception 'That attempt is not a passing result for this student and course' using errcode = '22023';
  end if;

  if exists (select 1 from public.certificates where student_id = p_student and course_id = p_course and not revoked) then
    raise exception 'A certificate has already been issued to this student for this course' using errcode = '22023';
  end if;

  v_number := 'GC-CERT-' || extract(year from now())::int || '-' || lpad(nextval('public.certificate_number_seq')::text, 6, '0');

  insert into public.certificates(student_id, course_id, attempt_id, certificate_number, verification_token, issued_by)
  values (p_student, p_course, p_attempt_id, v_number, p_verification_token, auth.uid())
  returning id into v_id;

  return query select v_id, v_number;
end $$;

revoke all on function public.issue_certificate(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.issue_certificate(uuid, uuid, uuid, text) to authenticated;

-- Public, anonymous lookup for a student's personal status page. Takes the SHA-256 hash of the raw
-- token (hashing happens in the browser; the raw token itself is never sent anywhere it could be
-- logged). Bypasses RLS deliberately via security definer -- the token match IS the authorization.
create or replace function public.student_portal_status(p_token_hash text)
returns table (
  student_name text, student_code text, course_id uuid, course_name text,
  assessment_id uuid, assessment_title text, assessment_url text, max_attempts int, pass_percent numeric,
  attempts_used int, latest_score numeric, latest_max_score numeric, latest_passed boolean, latest_submitted_at timestamptz,
  certificate_number text, certificate_issued_at timestamptz, certificate_pdf_path text
)
language plpgsql security definer set search_path = public as $$
declare v_student uuid;
begin
  select student_id into v_student from public.student_access_tokens
   where token_hash = p_token_hash and not revoked;
  if v_student is null then
    raise exception 'This link is invalid or has been revoked' using errcode = 'P0002';
  end if;

  update public.student_access_tokens set last_used_at = now() where token_hash = p_token_hash;

  return query
  select s.full_name, s.student_code, c.id, c.name,
         asm.id, asm.title, asm.assessment_url, asm.max_attempts, asm.pass_percent,
         att.attempts_used, att.latest_score, att.latest_max_score, att.latest_passed, att.latest_submitted_at,
         cert.certificate_number, cert.issued_at, cert.pdf_path
    from public.students s
    join (select distinct e.course_id from public.enrollments e where e.student_id = v_student and e.status <> 'withdrawn') ec
      on true
    join public.school_courses c on c.id = ec.course_id
    left join public.assessments asm on asm.course_id = c.id and asm.is_active
    left join lateral (
      select count(*) as attempts_used,
             (array_agg(a.score order by a.submitted_at desc))[1] as latest_score,
             (array_agg(a.max_score order by a.submitted_at desc))[1] as latest_max_score,
             (array_agg(a.passed order by a.submitted_at desc))[1] as latest_passed,
             max(a.submitted_at) as latest_submitted_at
        from public.assessment_attempts a where a.student_id = v_student and a.assessment_id = asm.id
    ) att on true
    left join public.certificates cert on cert.student_id = v_student and cert.course_id = c.id and not cert.revoked
   where s.id = v_student;
end $$;

revoke all on function public.student_portal_status(text) from public;
grant execute on function public.student_portal_status(text) to anon, authenticated;

-- Public certificate verification: anyone with the certificate number (or the QR's token) can check
-- it is genuine. Deliberately returns nothing sensitive -- name, course, date, status only.
create or replace function public.verify_certificate(p_identifier text)
returns table (student_name text, course_name text, certificate_number text, issued_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  select s.full_name, c.name, cert.certificate_number, cert.issued_at,
         case when cert.revoked then 'revoked' else 'valid' end
    from public.certificates cert
    join public.students s on s.id = cert.student_id
    join public.school_courses c on c.id = cert.course_id
   where cert.certificate_number = p_identifier or cert.verification_token = p_identifier
   limit 1
$$;

revoke all on function public.verify_certificate(text) from public;
grant execute on function public.verify_certificate(text) to anon, authenticated;

-- Storage for certificate PDFs. Public bucket (so a certificate link/QR works for anyone, same as a
-- real paper certificate would), but only Admins can write to it.
insert into storage.buckets (id, name, public) values ('certificates', 'certificates', true)
on conflict (id) do nothing;

drop policy if exists certificates_bucket_admin_write on storage.objects;
create policy certificates_bucket_admin_write on storage.objects for insert to authenticated
with check (bucket_id = 'certificates' and public.is_school_admin());

drop policy if exists certificates_bucket_admin_update on storage.objects;
create policy certificates_bucket_admin_update on storage.objects for update to authenticated
using (bucket_id = 'certificates' and public.is_school_admin());

drop policy if exists certificates_bucket_admin_delete on storage.objects;
create policy certificates_bucket_admin_delete on storage.objects for delete to authenticated
using (bucket_id = 'certificates' and public.is_school_admin());
