import React, { useEffect, useState } from 'react';
import { MessageCircle, Copy, RefreshCw } from 'lucide-react';
import { Modal } from '../common/Modal';
import { feesService } from '../../services/feesService';
import { academicsService } from '../../services/academicsService';

interface Row { student_id: string; student_name: string; phone: string | null; link: string }

// Indian numbers in this CRM are stored as plain 10-digit local numbers. wa.me needs the full
// international number with no leading 0 or +. Default to India (91) when we see a bare 10-digit
// number; otherwise pass through whatever digits are there (covers a number already saved with a
// country code).
function toWhatsAppDigits(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length > 10) return digits;
  return null;
}

function waLink(phone: string | null, message: string): string | null {
  const digits = toWhatsAppDigits(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export const SendLinksModal: React.FC<{ batchId: string | null; batchName: string; courseName: string | null; onClose: () => void }> = ({ batchId, batchName, courseName, onClose }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    if (!batchId) return;
    setLoading(true); setError('');
    try {
      const roster = await feesService.roster({ batchId, includeWithdrawn: false });
      const active = roster.filter((r) => r.enrollment_status === 'active');
      if (active.length === 0) { setRows([]); return; }
      const links = await academicsService.bulkCreateStudentAccessLinks(active.map((r) => r.student_id));
      setRows(active.map((r) => ({ student_id: r.student_id, student_name: r.student_name, phone: r.phone, link: links[r.student_id] })));
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };

  useEffect(() => { if (batchId) void load(); else setRows([]); }, [batchId]); // eslint-disable-line react-hooks/exhaustive-deps

  const messageFor = (name: string, link: string) =>
    `Hi ${name}, here's your personal link to take your ${courseName || 'course'} assessment and check your certificate status:\n${link}`;

  const copyAll = () => {
    const text = rows.map((r) => `${r.student_name}\t${r.phone || ''}\t${r.link}`).join('\n');
    navigator.clipboard.writeText(text);
  };

  return (
    <Modal isOpen={!!batchId} onClose={onClose} title="Send assessment links" subtitle={`${batchName}${courseName ? ' · ' + courseName : ''}`} maxWidth="2xl">
      {error && <div className="mb-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">{error}</div>}
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs text-slate-500">A fresh personal link was generated for every currently active student in this batch. Each link works until you revoke it.</p>
        <div className="flex gap-2 shrink-0">
          <button onClick={() => void load()} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"><RefreshCw className="w-3.5 h-3.5" />Regenerate all</button>
          <button onClick={copyAll} disabled={rows.length === 0} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-50"><Copy className="w-3.5 h-3.5" />Copy all</button>
        </div>
      </div>

      {loading ? (
        <div className="h-40 bg-slate-100 rounded-lg animate-pulse" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-400 text-center py-8">No active students in this batch.</p>
      ) : (
        <div className="border border-slate-200 rounded-lg overflow-hidden max-h-[420px] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500 sticky top-0">
              <tr><th className="text-left py-2 px-3">Student</th><th className="text-left py-2 px-3">Phone</th><th className="text-right py-2 px-3">Send</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const link = waLink(r.phone, messageFor(r.student_name, r.link));
                return (
                  <tr key={r.student_id}>
                    <td className="py-2 px-3 font-medium text-slate-900">{r.student_name}</td>
                    <td className="py-2 px-3 text-slate-500">{r.phone || '—'}</td>
                    <td className="py-2 px-3">
                      <div className="flex justify-end gap-1.5">
                        <button onClick={() => navigator.clipboard.writeText(r.link)} title="Copy link" className="p-1.5 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"><Copy className="w-3.5 h-3.5" /></button>
                        {link ? (
                          <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-md hover:bg-emerald-700"><MessageCircle className="w-3.5 h-3.5" />WhatsApp</a>
                        ) : <span className="text-[11px] text-slate-400">No phone</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
};
