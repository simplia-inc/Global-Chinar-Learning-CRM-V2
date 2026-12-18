import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, Clock, Download, ExternalLink, Award } from 'lucide-react';
import { BrandLogo } from '../common/BrandLogo';
import { academicsService, type StudentPortalRow } from '../../services/academicsService';

export const StudentPortalPage: React.FC<{ token: string }> = ({ token }) => {
  const [rows, setRows] = useState<StudentPortalRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    academicsService.studentPortalStatus(token).then(setRows).catch((e) => setError(e.message));
  }, [token]);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center py-10 px-4">
      <BrandLogo size={56} className="mb-4" />
      <h1 className="text-xl font-bold text-slate-900 mb-1">Global Chinar Digital Marketing School</h1>
      <p className="text-sm text-slate-500 mb-8">Your assessment & certificate status</p>

      <div className="w-full max-w-2xl space-y-4">
        {error && (
          <div className="p-6 bg-white border border-rose-200 rounded-xl text-center">
            <p className="text-rose-700 font-semibold">This link is invalid or has expired.</p>
            <p className="text-sm text-slate-500 mt-1">Please contact the school for a new link.</p>
          </div>
        )}

        {!error && !rows && <div className="h-40 bg-white border border-slate-200 rounded-xl animate-pulse" />}

        {rows && rows.length > 0 && (
          <p className="text-sm text-slate-600 text-center">Welcome, <span className="font-semibold">{rows[0].student_name}</span> ({rows[0].student_code})</p>
        )}

        {rows?.map((r) => (
          <div key={r.course_id} className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-bold text-slate-900 mb-4">{r.course_name}</h2>

            {!r.assessment_id ? (
              <p className="text-sm text-slate-400">No assessment has been set up for this course yet.</p>
            ) : r.certificate_number ? (
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-2 text-emerald-700 font-semibold">
                  <Award className="w-5 h-5" /> Certified — {r.certificate_number}
                </div>
                {r.certificate_pdf_path && (
                  <a href={academicsService.certificatePdfUrl(r.certificate_pdf_path)} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800">
                    <Download className="w-4 h-4" /> Download certificate
                  </a>
                )}
              </div>
            ) : r.latest_score != null ? (
              <div className="space-y-3">
                <div className={`flex items-center gap-2 font-semibold ${r.latest_passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {r.latest_passed ? <CheckCircle2 className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
                  {r.latest_passed ? 'Passed' : 'Not passed'} — {r.latest_score} / {r.latest_max_score}
                </div>
                {!r.latest_passed && (
                  <>
                    <p className="text-sm text-slate-500">
                      {r.max_attempts && (r.attempts_used || 0) >= r.max_attempts
                        ? 'You have used all your allowed attempts. Please contact the school.'
                        : 'You can retake the assessment.'}
                    </p>
                    {r.assessment_url && (!r.max_attempts || (r.attempts_used || 0) < r.max_attempts) && (
                      <a href={r.assessment_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 underline">
                        Retake assessment <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </>
                )}
                {r.latest_passed && <p className="text-sm text-slate-500">Your certificate will appear here once it's issued.</p>}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-amber-700 font-semibold"><Clock className="w-5 h-5" /> Assessment pending</div>
                {r.assessment_url && (
                  <a href={r.assessment_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800">
                    Take the assessment <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
            )}
          </div>
        ))}

        {rows && rows.length === 0 && (
          <div className="p-6 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-400">No course enrolment found.</div>
        )}
      </div>
    </div>
  );
};
