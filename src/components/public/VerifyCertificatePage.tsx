import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldX, ShieldAlert } from 'lucide-react';
import { BrandLogo } from '../common/BrandLogo';
import { academicsService, type VerifyResult } from '../../services/academicsService';

export const VerifyCertificatePage: React.FC<{ token: string }> = ({ token }) => {
  const [result, setResult] = useState<VerifyResult | null | 'notfound'>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    academicsService.verifyCertificate(token).then((r) => setResult(r || 'notfound')).catch((e) => setError(e.message));
  }, [token]);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center py-10 px-4">
      <BrandLogo size={56} className="mb-4" />
      <h1 className="text-lg font-bold text-slate-900 mb-6">Certificate Verification</h1>

      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 text-center">
        {error && <p className="text-rose-700 text-sm">{error}</p>}
        {!error && result === null && <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />}

        {result === 'notfound' && (
          <>
            <ShieldX className="w-12 h-12 text-rose-500 mx-auto mb-3" />
            <p className="font-semibold text-slate-900">Certificate not found</p>
            <p className="text-sm text-slate-500 mt-1">This verification link does not match any issued certificate.</p>
          </>
        )}

        {result && result !== 'notfound' && result.revoked && (
          <>
            <ShieldAlert className="w-12 h-12 text-amber-500 mx-auto mb-3" />
            <p className="font-semibold text-slate-900">This certificate has been revoked</p>
            <p className="text-sm text-slate-500 mt-1">{result.certificate_number}</p>
          </>
        )}

        {result && result !== 'notfound' && !result.revoked && (
          <>
            <ShieldCheck className="w-12 h-12 text-emerald-600 mx-auto mb-3" />
            <p className="font-semibold text-slate-900">Valid certificate</p>
            <div className="mt-4 text-left text-sm space-y-2 border-t border-slate-100 pt-4">
              <div><span className="text-slate-400">Name</span><div className="font-semibold">{result.student_name}</div></div>
              <div><span className="text-slate-400">Course</span><div className="font-semibold">{result.course_name}</div></div>
              <div><span className="text-slate-400">Certificate No.</span><div className="font-semibold">{result.certificate_number}</div></div>
              <div><span className="text-slate-400">Issued</span><div className="font-semibold">{new Date(result.issued_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
