import { getSupabaseClient } from '../lib/supabase';

const fail = (e: { message: string }) => new Error(e.message);

export interface CourseAssessment {
  id: string;
  course_id: string;
  title: string;
  assessment_url: string | null;
  passing_score: number;
  max_score: number;
  max_attempts: number | null;
  is_active: boolean;
  response_sheet_method: 'shared_link' | 'service_account' | null;
  response_spreadsheet_id: string | null;
  response_worksheet_gid: string | null;
  certificate_html: string | null;
  created_at: string;
}

export interface RosterRow {
  student_id: string;
  student_code: string | null;
  student_name: string;
  attempt_id: string | null;
  attempts_used: number | null;
  latest_score: number | null;
  latest_max_score: number | null;
  latest_passed: boolean | null;
  latest_submitted_at: string | null;
  certificate_id: string | null;
  certificate_number: string | null;
  certificate_issued_at: string | null;
  certificate_revoked: boolean | null;
}

export interface StudentPortalRow {
  student_name: string;
  student_code: string | null;
  course_id: string;
  course_name: string;
  assessment_id: string | null;
  assessment_url: string | null;
  max_attempts: number | null;
  passing_score: number | null;
  attempts_used: number | null;
  latest_score: number | null;
  latest_max_score: number | null;
  latest_passed: boolean | null;
  latest_submitted_at: string | null;
  certificate_number: string | null;
  certificate_issued_at: string | null;
  certificate_pdf_path: string | null;
}

export interface VerifyResult {
  student_name: string;
  course_name: string;
  certificate_number: string;
  issued_at: string;
  revoked: boolean;
}

// -- crypto helpers -----------------------------------------------------

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const academicsService = {
  // -- admin: assessments ------------------------------------------------
  async listAssessments(): Promise<CourseAssessment[]> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { data, error } = await db.from('course_assessments').select('*').order('created_at', { ascending: false });
    if (error) throw fail(error);
    return (data || []) as CourseAssessment[];
  },
  async getAssessmentByCourse(courseId: string): Promise<CourseAssessment | null> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { data, error } = await db.from('course_assessments').select('*').eq('course_id', courseId).maybeSingle();
    if (error) throw fail(error);
    return (data || null) as CourseAssessment | null;
  },
  async upsertAssessment(payload: Partial<CourseAssessment> & { course_id: string }): Promise<void> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { error } = await db.from('course_assessments').upsert(payload, { onConflict: 'course_id' });
    if (error) throw fail(error);
  },

  // -- admin: roster + attempts -------------------------------------------
  async roster(courseId: string): Promise<RosterRow[]> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { data, error } = await db.rpc('course_assessment_roster', { p_course_id: courseId });
    if (error) throw fail(error);
    return (data || []) as RosterRow[];
  },
  async recordAttempt(studentId: string, courseAssessmentId: string, score: number, maxScore: number, notes?: string): Promise<string> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { data, error } = await db.rpc('record_assessment_attempt', {
      p_student: studentId, p_course_assessment: courseAssessmentId, p_score: score, p_max_score: maxScore, p_notes: notes || null,
    });
    if (error) throw fail(error);
    return data as string;
  },

  // -- admin: certificates -------------------------------------------------
  // Two steps on purpose: the certificate number and the verification token (needed inside the
  // PDF itself, for its printed number and its QR code) only exist once the DB has validated the
  // pass and minted them -- so we mint first, then render the PDF, then upload it.
  async mintCertificate(studentId: string, courseId: string, attemptId: string): Promise<{ certificateId: string; certificateNumber: string; token: string; path: string }> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const token = randomToken();
    const path = `${token}.pdf`;
    const { data, error } = await db.rpc('issue_certificate', {
      p_student: studentId, p_course: courseId, p_attempt_id: attemptId, p_verification_token: token, p_pdf_storage_path: path,
    });
    if (error) throw fail(error);
    const row = Array.isArray(data) ? data[0] : data;
    return { certificateId: row.certificate_id, certificateNumber: row.certificate_number, token, path };
  },
  async uploadCertificatePdf(path: string, pdfBlob: Blob): Promise<string> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { error } = await db.storage.from('certificates').upload(path, pdfBlob, { contentType: 'application/pdf', upsert: true });
    if (error) throw fail(error);
    return db.storage.from('certificates').getPublicUrl(path).data.publicUrl;
  },
  async revokeCertificate(certificateId: string, reason: string): Promise<void> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { error } = await db.rpc('revoke_certificate', { p_certificate_id: certificateId, p_reason: reason });
    if (error) throw fail(error);
  },
  certificatePdfUrl(path: string): string {
    const db = getSupabaseClient(); if (!db) return '';
    return db.storage.from('certificates').getPublicUrl(path).data.publicUrl;
  },

  // -- admin: student access links ------------------------------------------
  async createStudentAccessLink(studentId: string): Promise<string> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const token = randomToken();
    const hash = await sha256Hex(token);
    const { error } = await db.from('student_access_tokens').insert({ student_id: studentId, token_hash: hash });
    if (error) throw fail(error);
    return `${window.location.origin}/my/${token}`;
  },
  async bulkCreateStudentAccessLinks(studentIds: string[]): Promise<Record<string, string>> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const tokens = await Promise.all(studentIds.map(async (id) => {
      const token = randomToken();
      return { student_id: id, token_hash: await sha256Hex(token), token };
    }));
    const { error } = await db.from('student_access_tokens').insert(tokens.map(({ student_id, token_hash }) => ({ student_id, token_hash })));
    if (error) throw fail(error);
    const out: Record<string, string> = {};
    tokens.forEach((t) => { out[t.student_id] = `${window.location.origin}/my/${t.token}`; });
    return out;
  },
  async revokeStudentAccessLinks(studentId: string): Promise<void> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { error } = await db.from('student_access_tokens').update({ revoked: true }).eq('student_id', studentId).eq('revoked', false);
    if (error) throw fail(error);
  },

  // -- public: student portal + verification --------------------------------
  async studentPortalStatus(token: string): Promise<StudentPortalRow[]> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const hash = await sha256Hex(token);
    const { data, error } = await db.rpc('student_portal_status', { p_token_hash: hash });
    if (error) throw fail(error);
    return (data || []) as StudentPortalRow[];
  },
  async verifyCertificate(token: string): Promise<VerifyResult | null> {
    const db = getSupabaseClient(); if (!db) throw new Error('Supabase is not configured.');
    const { data, error } = await db.rpc('verify_certificate', { p_token: token });
    if (error) throw fail(error);
    const row = Array.isArray(data) ? data[0] : data;
    return (row || null) as VerifyResult | null;
  },
};
