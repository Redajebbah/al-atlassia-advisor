/**
 * POST /api/notify — envoie à l'agence la demande saisie dans le chatbot (fournisseur : Resend).
 *
 * Sécurité :
 * - destinataire FIXE côté serveur (NOTIFY_TO) : impossible d'envoyer ailleurs (pas de relais ouvert) ;
 * - l'e-mail est construit ici à partir de données validées et échappées (aucun HTML venant du client) ;
 * - origine du site vérifiée, champ anti-robot, limite de débit par IP, taille de requête bornée ;
 * - clé d'idempotence : un « Réessayer » ne crée pas de doublon ;
 * - la clé API reste sur le serveur et aucune donnée personnelle n'est écrite dans les journaux.
 *
 * Variables d'environnement (Vercel) :
 *   RESEND_API_KEY   clé API Resend (obligatoire)
 *   NOTIFY_TO        destinataire, par défaut aalatlassia@gmail.com
 *   NOTIFY_FROM      expéditeur vérifié, ex. "Chatbot Al Atlassia <notifications@alatlassiaassurances.com>"
 *   ALLOWED_ORIGINS  origines autorisées, séparées par des virgules (facultatif)
 */

type Req = {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
};
type Res = {
  status: (code: number) => Res;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
};

export type NotifyPayload = {
  requestId: string;
  language: 'fr' | 'ar';
  insuranceType: string;
  details: { label: string; value: string }[];
  client: {
    fullName: string;
    phone: string;
    city: string;
    contactPreference: string;
    preferredDay: string;
    preferredHour: string;
  };
  website?: string; // champ piège : doit rester vide
};

const INSURANCE_LABELS: Record<string, string> = {
  automobile: 'Assurance Automobile',
  habitation: 'Assurance Habitation',
  sante: 'Assurance Santé',
  vie: 'Assurance Vie',
  entreprises: 'Assurance Entreprises',
  professionnels: 'Assurance Professionnels',
  scolaire: 'Assurance Scolaire',
  autres: 'Autres Assurances',
  transport_public: 'Assurance Transport Public des Voyageurs',
  renouvellement: 'Renouvellement de contrat',
};

const DEFAULT_ORIGINS = [
  'https://alatlassiaassurances.com',
  'https://www.alatlassiaassurances.com',
  'https://al-atlassia-advisor.vercel.app',
];

const MAX_BODY_BYTES = 10_000;
const RATE_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };
const hits = new Map<string, number[]>();

const header = (req: Req, name: string) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

const isAllowedOrigin = (origin: string | undefined) => {
  if (!origin) return false;
  const configured = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const allowed = configured.length ? configured : DEFAULT_ORIGINS;
  if (allowed.includes(origin)) return true;
  // Préviews Vercel du projet et développement local
  return /^https:\/\/al-atlassia-advisor-[a-z0-9-]+\.vercel\.app$/.test(origin)
    || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
};

const rateLimited = (ip: string) => {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < RATE_LIMIT.windowMs);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > RATE_LIMIT.max;
};

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Valide et normalise la requête ; renvoie null si elle n'est pas acceptable. */
export const parsePayload = (raw: unknown): NotifyPayload | null => {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, any>;
  const client = b.client && typeof b.client === 'object' ? b.client : {};

  const payload: NotifyPayload = {
    requestId: str(b.requestId, 64),
    language: b.language === 'ar' ? 'ar' : 'fr',
    insuranceType: str(b.insuranceType, 40),
    details: Array.isArray(b.details)
      ? b.details.slice(0, 25)
          .map((d: any) => ({ label: str(d?.label, 80), value: str(d?.value, 1500) }))
          .filter((d: { label: string; value: string }) => d.label && d.value)
      : [],
    client: {
      fullName: str(client.fullName, 120),
      phone: str(client.phone, 20),
      city: str(client.city, 120),
      contactPreference: str(client.contactPreference, 60),
      preferredDay: str(client.preferredDay, 40),
      preferredHour: str(client.preferredHour, 40),
    },
    website: str(b.website, 200),
  };

  const phone = payload.client.phone.replace(/[\s.-]/g, '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(payload.requestId)) return null;
  if (!INSURANCE_LABELS[payload.insuranceType]) return null;
  if (payload.client.fullName.length < 2) return null;
  if (!/^(?:\+212|0)[5-7]\d{8}$/.test(phone)) return null;
  return payload;
};

const esc = (v: string) =>
  v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** 06 12 34 56 78 -> 212612345678 (format international pour tel: et WhatsApp) */
const internationalPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, '');
  return digits.startsWith('212') ? digits : `212${digits.replace(/^0/, '')}`;
};

const formatDate = (d: Date) =>
  new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: 'Africa/Casablanca',
  }).format(d);

/** Construit l'e-mail (HTML compatible clients mail + version texte). */
export const renderEmail = (p: NotifyPayload, now = new Date()) => {
  const insurance = INSURANCE_LABELS[p.insuranceType];
  const intl = internationalPhone(p.client.phone);
  const date = formatDate(now);
  const lang = p.language === 'ar' ? 'Arabe' : 'Français';
  const slot = [p.client.preferredDay, p.client.preferredHour].filter(Boolean).join(' · ') || 'Non précisé';

  const subject = `Nouvelle demande – ${insurance} – ${p.client.fullName}`;

  const clientRows: [string, string][] = [
    ['Téléphone', `<a href="tel:+${intl}" style="color:#1e3a6f;font-weight:600;text-decoration:none">${esc(p.client.phone)}</a>`],
    ['Ville', esc(p.client.city || 'Non précisée')],
    ['Moyen de contact', esc(p.client.contactPreference || 'Non précisé')],
  ];

  const row = (label: string, value: string, i: number) => `
      <tr>
        <td style="padding:12px 16px;background:${i % 2 ? '#ffffff' : '#f7f9fc'};color:#64748b;font-size:13px;width:40%;vertical-align:top;border-bottom:1px solid #eef2f7">${label}</td>
        <td style="padding:12px 16px;background:${i % 2 ? '#ffffff' : '#f7f9fc'};color:#1a2947;font-size:14px;font-weight:600;vertical-align:top;border-bottom:1px solid #eef2f7">${value}</td>
      </tr>`;

  const detailsHtml = p.details.length
    ? p.details.map((d, i) => row(esc(d.label), esc(d.value).replace(/\n/g, '<br>'), i)).join('')
    : row('Détails', 'Aucun détail complémentaire', 0);

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#eef2f7;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`${insurance} — ${p.client.fullName}, ${p.client.city || ''} — à rappeler : ${slot}`)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(30,58,111,0.08)">

        <!-- En-tête -->
        <tr><td bgcolor="#1e3a6f" style="background:#1e3a6f;background-image:linear-gradient(135deg,#1a2f5a 0%,#1e3a6f 100%);padding:28px 32px">
          <p style="margin:0;color:#bfdbfe;font-size:12px;letter-spacing:2px;text-transform:uppercase;font-weight:600">Al Atlassia Assurances</p>
          <h1 style="margin:6px 0 0;color:#ffffff;font-size:22px;line-height:1.3;font-weight:700">Nouvelle demande via le chatbot</h1>
          <p style="margin:8px 0 0;color:#dbeafe;font-size:13px">${esc(date)}</p>
        </td></tr>
        <tr><td style="height:4px;background:#e94b6f;line-height:4px;font-size:0">&nbsp;</td></tr>

        <!-- Type d'assurance -->
        <tr><td style="padding:28px 32px 8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td>
                <p style="margin:0;color:#64748b;font-size:12px;text-transform:uppercase;letter-spacing:1px;font-weight:600">Type de demande</p>
                <p style="margin:4px 0 0;color:#1e3a6f;font-size:20px;font-weight:700">${esc(insurance)}</p>
              </td>
              <td align="right" style="vertical-align:top">
                <span style="display:inline-block;padding:5px 12px;border-radius:999px;background:#eef2ff;color:#1e3a6f;font-size:12px;font-weight:600">${lang}</span>
              </td>
            </tr>
          </table>
        </td></tr>

        <!-- Client -->
        <tr><td style="padding:20px 32px 8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
            <tr><td colspan="2" style="padding:18px 16px 14px;background:#f8fafc;border-bottom:1px solid #e2e8f0">
              <p style="margin:0;color:#64748b;font-size:12px;text-transform:uppercase;letter-spacing:1px;font-weight:600">Client</p>
              <p style="margin:4px 0 0;color:#1a2947;font-size:18px;font-weight:700">${esc(p.client.fullName)}</p>
            </td></tr>
            ${clientRows.map(([l, v], i) => row(l, v, i + 1)).join('')}
            <tr><td colspan="2" style="padding:14px 16px;background:#fff7ed;color:#9a3412;font-size:14px">
              <strong>À rappeler :</strong> ${esc(slot)}
            </td></tr>
          </table>
        </td></tr>

        <!-- Actions -->
        <tr><td style="padding:20px 32px 8px" align="center">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="padding:0 6px"><a href="tel:+${intl}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#1e3a6f;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">Appeler le client</a></td>
            <td style="padding:0 6px"><a href="https://wa.me/${intl}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#16a34a;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">WhatsApp</a></td>
          </tr></table>
        </td></tr>

        <!-- Détails -->
        <tr><td style="padding:24px 32px 8px">
          <p style="margin:0 0 10px;color:#64748b;font-size:12px;text-transform:uppercase;letter-spacing:1px;font-weight:600">Détails de la demande</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
            ${detailsHtml}
          </table>
        </td></tr>

        <!-- Pied -->
        <tr><td style="padding:28px 32px;color:#94a3b8;font-size:12px;line-height:1.6;border-top:1px solid #eef2f7">
          Message automatique envoyé par l'assistant du site <a href="https://alatlassiaassurances.com" style="color:#64748b">alatlassiaassurances.com</a>.<br>
          Référence : ${esc(p.requestId)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    'AL ATLASSIA ASSURANCES — Nouvelle demande via le chatbot',
    date,
    '',
    `Type de demande : ${insurance} (${lang})`,
    '',
    'CLIENT',
    `Nom : ${p.client.fullName}`,
    `Téléphone : ${p.client.phone}`,
    `Ville : ${p.client.city || 'Non précisée'}`,
    `Moyen de contact : ${p.client.contactPreference || 'Non précisé'}`,
    `À rappeler : ${slot}`,
    `WhatsApp : https://wa.me/${intl}`,
    '',
    'DÉTAILS',
    ...(p.details.length ? p.details.map(d => `${d.label} : ${d.value}`) : ['Aucun détail complémentaire']),
    '',
    `Référence : ${p.requestId}`,
  ].join('\n');

  return { subject, html, text };
};

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  const origin = header(req, 'origin');
  if (!isAllowedOrigin(origin)) return res.status(403).json({ ok: false, error: 'forbidden' });

  if (!(header(req, 'content-type') || '').includes('application/json')) {
    return res.status(415).json({ ok: false, error: 'unsupported_media_type' });
  }
  if (Number(header(req, 'content-length') || 0) > MAX_BODY_BYTES) {
    return res.status(413).json({ ok: false, error: 'payload_too_large' });
  }

  const ip = (header(req, 'x-forwarded-for') || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  if (rateLimited(ip)) return res.status(429).json({ ok: false, error: 'too_many_requests' });

  let body: unknown = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }

  // Robot : on répond comme si tout allait bien, sans rien envoyer
  if (body && typeof body === 'object' && str((body as any).website, 200)) {
    return res.status(200).json({ ok: true });
  }

  const payload = parsePayload(body);
  if (!payload) return res.status(400).json({ ok: false, error: 'invalid_request' });

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('[notify] RESEND_API_KEY manquante');
    return res.status(500).json({ ok: false, error: 'not_configured' });
  }

  const { subject, html, text } = renderEmail(payload);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `chatbot-${payload.requestId}`,
      },
      body: JSON.stringify({
        from: process.env.NOTIFY_FROM || 'Chatbot Al Atlassia <onboarding@resend.dev>',
        to: [process.env.NOTIFY_TO || 'aalatlassia@gmail.com'],
        subject,
        html,
        text,
        tags: [{ name: 'source', value: 'chatbot' }, { name: 'insurance', value: payload.insuranceType }],
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      // Statut et code d'erreur seulement : jamais le contenu de la demande
      const err = await resp.json().catch(() => ({}));
      console.error('[notify] Resend a refusé l’envoi', resp.status, (err as any)?.name || '');
      return res.status(502).json({ ok: false, error: 'provider_error' });
    }

    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('[notify] envoi impossible', (e as Error)?.name || 'error');
    return res.status(504).json({ ok: false, error: 'provider_unreachable' });
  } finally {
    clearTimeout(timeout);
  }
}
