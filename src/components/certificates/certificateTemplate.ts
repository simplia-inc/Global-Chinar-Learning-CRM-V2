import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import QRCode from 'qrcode';

// A clean, professional placeholder design. Every course can override this via its own
// certificate_html (set in the Assessments admin tab) once the real template is available --
// swapping the HTML is a data change, not a code change. Supported placeholders:
// {{student_name}} {{course_name}} {{certificate_number}} {{issue_date}} {{qr_code}}
export const DEFAULT_CERTIFICATE_HTML = `
<div style="width:1600px;height:1131px;box-sizing:border-box;padding:70px;background:#fdfcf9;
  border:14px solid #0f172a;outline:3px solid #c9a55c;outline-offset:-24px;
  font-family:Georgia,'Times New Roman',serif;display:flex;flex-direction:column;align-items:center;
  justify-content:center;text-align:center;color:#0f172a;position:relative;">
  <div style="letter-spacing:6px;font-size:22px;color:#c9a55c;font-weight:bold;">GLOBAL CHINAR DIGITAL MARKETING SCHOOL</div>
  <div style="font-size:52px;margin-top:28px;font-weight:bold;">Certificate of Completion</div>
  <div style="font-size:20px;margin-top:40px;color:#475569;">This is to certify that</div>
  <div style="font-size:44px;margin-top:18px;font-weight:bold;border-bottom:2px solid #c9a55c;padding-bottom:14px;min-width:600px;">{{student_name}}</div>
  <div style="font-size:20px;margin-top:30px;color:#475569;">has successfully completed the course</div>
  <div style="font-size:30px;margin-top:14px;font-weight:bold;">{{course_name}}</div>
  <div style="display:flex;gap:90px;margin-top:60px;align-items:center;">
    <div>
      <div style="font-size:14px;color:#64748b;">Certificate No.</div>
      <div style="font-size:18px;font-weight:bold;">{{certificate_number}}</div>
    </div>
    <div>
      <div style="font-size:14px;color:#64748b;">Issued On</div>
      <div style="font-size:18px;font-weight:bold;">{{issue_date}}</div>
    </div>
    <div>{{qr_code}}</div>
  </div>
</div>`;

export function fillTemplate(html: string, vars: Record<string, string>): string {
  let out = html;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{{${k}}}`).join(v);
  }
  return out;
}

/**
 * Renders a certificate (HTML template with placeholders already filled, EXCEPT {{qr_code}}
 * which this function fills itself) to a PDF Blob. Runs entirely in the browser -- no server
 * round-trip, no headless-browser dependency.
 */
export async function renderCertificatePdf(filledHtmlWithoutQr: string, verifyUrl: string): Promise<Blob> {
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, { margin: 1, width: 160 });
  const html = filledHtmlWithoutQr.split('{{qr_code}}').join(
    `<img src="${qrDataUrl}" width="110" height="110" style="display:block;" />`
  );

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-99999px';
  container.style.top = '0';
  container.innerHTML = html;
  document.body.appendChild(container);

  try {
    const target = container.firstElementChild as HTMLElement;
    const canvas = await html2canvas(target, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
    const imgData = canvas.toDataURL('image/png');

    const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    pdf.addImage(imgData, 'PNG', 0, 0, pageW, pageH);
    return pdf.output('blob');
  } finally {
    document.body.removeChild(container);
  }
}

export function formatIssueDate(d: Date = new Date()): string {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
