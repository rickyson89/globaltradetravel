// Travel documents, visa and flight statuses.

export const DOC_TYPES: Record<string, { label: string; help: string }> = {
  passport: { label: 'Passport (photo page)', help: 'A clear color scan or photo of the page with your photo. Your passport must be valid for at least 6 months after the trip.' },
  passport_photo: { label: 'Passport-style photo', help: 'A recent photo on a plain white background, face clearly visible, no glasses.' },
  visa_application: { label: 'Visa application form', help: 'The completed and signed China visa application form we sent you.' },
  immigration_proof: { label: 'Proof of legal status', help: 'Only if you are not a citizen of the country you live in: green card, residence permit or valid visa.' },
  china_visa: { label: 'China visa (approved)', help: 'A photo of the approved visa in your passport.' },
  travel_insurance: { label: 'Travel insurance', help: 'Your travel insurance policy or certificate.' },
};
export const STANDARD_DOCS = ['passport', 'passport_photo', 'visa_application'];

export const DOC_STATUS: Record<string, string> = { requested: 'Needed from you', uploaded: 'Received — being reviewed', approved: 'Approved', rejected: 'Please upload again' };
export const DOC_STATUS_STAFF: Record<string, string> = { requested: 'Requested', uploaded: 'To review', approved: 'Approved', rejected: 'Re-upload requested' };

export const VISA_STATUS: Record<string, string> = {
  not_started: 'Not started', documents_needed: 'Waiting for documents', submitted: 'Application submitted',
  approved: 'Visa approved', denied: 'Visa denied', not_required: 'No visa needed',
};
export const FLIGHT_STATUS: Record<string, string> = {
  not_booked: 'Not booked yet', pending: 'Being arranged', booked: 'Booked', own: 'Traveler booking own flights',
};

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const CHUNK = 900 * 1024; // below D1's per-row limit

export const ALLOWED_MIME: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif',
};

/** Checks the first bytes so a renamed file can't pretend to be a PDF or image. */
export function sniff(bytes: Uint8Array): string | null {
  const b = bytes;
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  const brand = String.fromCharCode(...b.slice(4, 12));
  if (brand.startsWith('ftyphei') || brand.startsWith('ftypmif1') || brand.startsWith('ftyphev') || brand.startsWith('ftypmsf1')) return 'image/heic';
  return null;
}

export async function storeFile(db: D1Database, docId: number, bytes: Uint8Array, name: string, mime: string): Promise<void> {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) parts.push(bytes.slice(i, i + CHUNK));
  await db.batch([
    db.prepare('DELETE FROM document_chunks WHERE document_id=?').bind(docId),
    ...parts.map((p, i) => db.prepare('INSERT INTO document_chunks (document_id, seq, data) VALUES (?,?,?)').bind(docId, i, p)),
    db.prepare(`UPDATE documents SET status='uploaded', file_name=?, mime=?, size_bytes=?, chunks=?, uploaded_at=strftime('%Y-%m-%dT%H:%M:%SZ','now'), reviewed_at=NULL, reviewed_by=NULL WHERE id=?`)
      .bind(name, mime, bytes.length, parts.length, docId),
  ]);
}

export async function readFile(db: D1Database, docId: number): Promise<Uint8Array | null> {
  const rows = (await db.prepare('SELECT data FROM document_chunks WHERE document_id=? ORDER BY seq').bind(docId).all<{ data: ArrayBuffer | number[] }>()).results;
  if (!rows.length) return null;
  const arrs = rows.map((r) => (r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : new Uint8Array(r.data as number[])));
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

export function safeFileName(name: string, mime: string): string {
  const base = name.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 60) || 'document';
  return `${base}.${ALLOWED_MIME[mime] || 'bin'}`;
}
