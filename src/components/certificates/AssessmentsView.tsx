import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Award, Link2, Settings, ShieldOff, CheckCircle2, XCircle, Copy } from 'lucide-react';
import { Modal } from '../common/Modal';
import { feesService } from '../../services/feesService';
import { academicsService, type CourseAssessment, type RosterRow } from '../../services/academicsService';
import { DEFAULT_CERTIFICATE_HTML, fillTemplate, renderCertificatePdf, formatIssueDate } from './certificateTemplate';

const input = 'w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/10';
const btn = 'px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export const AssessmentsView: React.FC = () => {
  const [courses, setCourses] = useState<Array<{ id: string; name: string }>>([]);
  const [courseId, setCourseId] = useState('');
  const [assessment, setAssessment] = useState<CourseAssessment | null>(null);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [attemptRow, setAttemptRow] = useState<RosterRow | null>(null);
  const [linkInfo, setLinkInfo] = useState<{ row: RosterRow; url: string } | null>(null);
  const [revokeRow, setRevokeRow] = useState<RosterRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => { feesService.listCourses().then((c) => setCourses(c.map((x) => ({ id: x.id, name: x.name })))).catch(() => undefined); }, []);

  const load = useCallback(async () => {
    if (!courseId) { setAssessment(null); setRoster([]); return; }
    setLoading(true); setError('');
    try {
      const [a, r] = await Promise.all([academicsService.getAssessmentByCourse(courseId), academicsService.roster(courseId)]);
      setAssessment(a); setRoster(r);
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, [courseId]);

  useEffect(() => { void load(); }, [load]);

  const courseName = useMemo(() => courses.find((c) => c.id === courseId)?.name || '', [courses, courseId]);

  const issue = async (row: RosterRow) => {
    if (!assessment || !row.attempt_id) return;
    setBusyId(row.student_id); setError('');
    try {
      // Mint first: this is what validates the pass server-side and generates the real
      // certificate number + verification token, which we need inside the PDF itself.
      const minted = await academicsService.mintCertificate(row.student_id, courseId, row.attempt_id);
      const html = fillTemplate(assessment.certificate_html || DEFAULT_CERTIFICATE_HTML, {
        student_name: row.student_name, course_name: courseName,
        certificate_number: minted.certificateNumber, issue_date: formatIssueDate(),
      });
      const verifyUrl = `${window.location.origin}/verify/${minted.token}`;
      const pdfBlob = await renderCertificatePdf(html, verifyUrl);
      await academicsService.uploadCertificatePdf(minted.path, pdfBlob);
      await load();
    } catch (e) { setError((e as Error).message); } finally { setBusyId(null); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold text-slate-900">Assessments & Certificates</h2>
        <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className={input + ' max-w-xs'}>
          <option value="">Select a course…</option>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {courseId && (
          <button onClick={() => setSettingsOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer">
            <Settings className="w-3.5 h-3.5" />Assessment settings
          </button>
        )}
        <button onClick={() => void load()} className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer" title="Refresh"><RefreshCw className="w-4 h-4" /></button>
      </div>

      {error && <div role="alert" className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">{error}</div>}

      {!courseId ? (
        <p className="text-sm text-slate-400">Choose a course to see its assessment and student results.</p>
      ) : !assessment ? (
        <div className="p-6 text-center bg-slate-50 border border-dashed border-slate-200 rounded-lg">
          <p className="text-sm text-slate-500 mb-3">No assessment set up yet for {courseName}.</p>
          <button onClick={() => setSettingsOpen(true)} className="px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-lg cursor-pointer">Set up assessment</button>
        </div>
      ) : loading ? (
        <div className="h-32 bg-slate-100 rounded-lg animate-pulse" />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="text-left py-2.5 px-3">Student</th>
                <th className="text-left py-2.5 px-3">Attempts</th>
                <th className="text-left py-2.5 px-3">Latest result</th>
                <th className="text-left py-2.5 px-3">Certificate</th>
                <th className="text-right py-2.5 px-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roster.map((r) => (
                <tr key={r.student_id}>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">{r.student_name}</div>
                    <div className="text-[11px] text-slate-400">{r.student_code || '—'}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">{r.attempts_used ?? 0}{assessment.max_attempts ? ` / ${assessment.max_attempts}` : ''}</td>
                  <td className="py-2.5 px-3">
                    {r.latest_score == null ? <span className="text-slate-400">Not attempted</span> : (
                      <span className={`inline-flex items-center gap-1 text-xs font-semibold ${r.latest_passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {r.latest_passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        {r.latest_score}/{r.latest_max_score} · {r.latest_passed ? 'Passed' : 'Failed'}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    {r.certificate_number ? (
                      <span className={`text-xs font-mono ${r.certificate_revoked ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{r.certificate_number}</span>
                    ) : <span className="text-slate-400 text-xs">Not issued</span>}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="flex justify-end gap-1.5 flex-wrap">
                      <button onClick={() => setAttemptRow(r)} className={btn + ' border border-slate-200 hover:bg-slate-50'}>Record result</button>
                      {r.latest_passed && !r.certificate_number && (
                        <button disabled={busyId === r.student_id} onClick={() => void issue(r)} className={btn + ' bg-slate-900 text-white hover:bg-slate-800'}>
                          <Award className="w-3 h-3 inline mr-1" />{busyId === r.student_id ? 'Issuing…' : 'Issue certificate'}
                        </button>
                      )}
                      {r.certificate_number && !r.certificate_revoked && (
                        <button onClick={() => setRevokeRow(r)} className={btn + ' border border-rose-200 text-rose-700 hover:bg-rose-50'}><ShieldOff className="w-3 h-3 inline mr-1" />Revoke</button>
                      )}
                      <button onClick={async () => { const url = await academicsService.createStudentAccessLink(r.student_id); setLinkInfo({ row: r, url }); }}
                        className={btn + ' border border-slate-200 hover:bg-slate-50'}><Link2 className="w-3 h-3 inline mr-1" />Student link</button>
                    </div>
                  </td>
                </tr>
              ))}
              {roster.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-slate-400 text-sm">No students enrolled in this course yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <SettingsModal courseId={courseId} courseName={courseName} assessment={assessment} isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)} onSaved={async () => { setSettingsOpen(false); await load(); }} />
      <AttemptModal row={attemptRow} assessment={assessment} onClose={() => setAttemptRow(null)} onSaved={async () => { setAttemptRow(null); await load(); }} />
      <LinkModal info={linkInfo} onClose={() => setLinkInfo(null)} />
      <RevokeModal row={revokeRow} onClose={() => setRevokeRow(null)} onDone={async () => { setRevokeRow(null); await load(); }} />
    </div>
  );
};

const SettingsModal: React.FC<{ courseId: string; courseName: string; assessment: CourseAssessment | null; isOpen: boolean; onClose: () => void; onSaved: () => void }> =
  ({ courseId, courseName, assessment, isOpen, onClose, onSaved }) => {
    const [url, setUrl] = useState(''); const [passScore, setPassScore] = useState('60'); const [maxScore, setMaxScore] = useState('100');
    const [maxAttempts, setMaxAttempts] = useState(''); const [active, setActive] = useState(true); const [html, setHtml] = useState('');
    const [saving, setSaving] = useState(false); const [err, setErr] = useState('');

    useEffect(() => {
      if (!isOpen) return;
      setUrl(assessment?.assessment_url || ''); setPassScore(String(assessment?.passing_score ?? 60));
      setMaxScore(String(assessment?.max_score ?? 100)); setMaxAttempts(assessment?.max_attempts ? String(assessment.max_attempts) : '');
      setActive(assessment?.is_active ?? true); setHtml(assessment?.certificate_html || '');
    }, [isOpen, assessment]);

    const save = async (e: React.FormEvent) => {
      e.preventDefault(); setSaving(true); setErr('');
      try {
        await academicsService.upsertAssessment({
          course_id: courseId, title: `${courseName} Assessment`, assessment_url: url.trim() || null,
          passing_score: Number(passScore) || 0, max_score: Number(maxScore) || 100,
          max_attempts: maxAttempts ? Number(maxAttempts) : null, is_active: active, certificate_html: html.trim() || null,
        });
        onSaved();
      } catch (e2) { setErr((e2 as Error).message); } finally { setSaving(false); }
    };

    return (
      <Modal isOpen={isOpen} onClose={onClose} title="Assessment settings" subtitle={courseName} maxWidth="2xl">
        {err && <div className="mb-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">{err}</div>}
        <form onSubmit={save} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Assessment link</label>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://forms.google.com/…" className={input} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div><label className="block text-xs font-medium text-slate-600 mb-1">Passing score</label><input value={passScore} onChange={(e) => setPassScore(e.target.value)} type="number" className={input} /></div>
            <div><label className="block text-xs font-medium text-slate-600 mb-1">Max score</label><input value={maxScore} onChange={(e) => setMaxScore(e.target.value)} type="number" className={input} /></div>
            <div><label className="block text-xs font-medium text-slate-600 mb-1">Max attempts</label><input value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} type="number" placeholder="Unlimited" className={input} /></div>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="accent-slate-900" />Active (shown to students)</label>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-600">Certificate template (HTML)</label>
              <button type="button" onClick={() => setHtml('')} className="text-[11px] text-slate-400 hover:text-slate-700 cursor-pointer">Use default design</button>
            </div>
            <textarea value={html} onChange={(e) => setHtml(e.target.value)} rows={6} placeholder="Leave blank to use the default placeholder design. Paste your own HTML with {{student_name}}, {{course_name}}, {{certificate_number}}, {{issue_date}}, {{qr_code}} placeholders once you have a real template."
              className={input + ' font-mono text-[11px]'} />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
            <button disabled={saving} className="px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-lg disabled:opacity-50 cursor-pointer">{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </Modal>
    );
  };

const AttemptModal: React.FC<{ row: RosterRow | null; assessment: CourseAssessment | null; onClose: () => void; onSaved: () => void }> = ({ row, assessment, onClose, onSaved }) => {
  const [score, setScore] = useState(''); const [maxScore, setMaxScore] = useState(''); const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { if (row && assessment) { setScore(''); setMaxScore(String(assessment.max_score)); setNotes(''); setErr(''); } }, [row, assessment]);
  if (!row || !assessment) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true); setErr('');
    try {
      await academicsService.recordAttempt(row.student_id, assessment.id, Number(score), Number(maxScore), notes.trim() || undefined);
      onSaved();
    } catch (e2) { setErr((e2 as Error).message); } finally { setSaving(false); }
  };

  return (
    <Modal isOpen={!!row} onClose={onClose} title="Record assessment result" subtitle={row.student_name} maxWidth="md">
      {err && <div className="mb-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">{err}</div>}
      <form onSubmit={submit} className="space-y-4">
        <p className="text-xs text-slate-500">Check the result in the external assessment tool, then enter it here. This is never taken from the student's browser.</p>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="block text-xs font-medium text-slate-600 mb-1">Score</label><input required value={score} onChange={(e) => setScore(e.target.value)} type="number" step="0.01" className={input} /></div>
          <div><label className="block text-xs font-medium text-slate-600 mb-1">Out of</label><input required value={maxScore} onChange={(e) => setMaxScore(e.target.value)} type="number" step="0.01" className={input} /></div>
        </div>
        <div><label className="block text-xs font-medium text-slate-600 mb-1">Notes (optional)</label><input value={notes} onChange={(e) => setNotes(e.target.value)} className={input} /></div>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
          <button disabled={saving} className="px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-lg disabled:opacity-50 cursor-pointer">{saving ? 'Saving…' : 'Save result'}</button>
        </div>
      </form>
    </Modal>
  );
};

const LinkModal: React.FC<{ info: { row: RosterRow; url: string } | null; onClose: () => void }> = ({ info, onClose }) => {
  if (!info) return null;
  return (
    <Modal isOpen={!!info} onClose={onClose} title="Student access link" subtitle={info.row.student_name} maxWidth="md">
      <p className="text-xs text-slate-500 mb-3">Share this link with the student (WhatsApp, email, SMS). It opens their personal status page — no login needed. Anyone with this exact link can view it, so share it only with the student.</p>
      <div className="flex items-center gap-2">
        <input readOnly value={info.url} className={input + ' font-mono text-xs'} onFocus={(e) => e.currentTarget.select()} />
        <button onClick={() => navigator.clipboard.writeText(info.url)} className="p-2 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"><Copy className="w-4 h-4" /></button>
      </div>
    </Modal>
  );
};

const RevokeModal: React.FC<{ row: RosterRow | null; onClose: () => void; onDone: () => void }> = ({ row, onClose, onDone }) => {
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { setReason(''); setErr(''); }, [row]);
  if (!row) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await academicsService.revokeCertificate(row.certificate_id as string, reason.trim()); onDone(); }
    catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen={!!row} onClose={onClose} title="Revoke certificate" subtitle={`${row.student_name} · ${row.certificate_number}`} maxWidth="md">
      {err && <div className="mb-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">{err}</div>}
      <form onSubmit={submit} className="space-y-4">
        <div><label className="block text-xs font-medium text-slate-600 mb-1">Reason</label><input required value={reason} onChange={(e) => setReason(e.target.value)} className={input} /></div>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
          <button disabled={busy} className="px-4 py-2 bg-rose-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 cursor-pointer">{busy ? 'Revoking…' : 'Revoke'}</button>
        </div>
      </form>
    </Modal>
  );
};
