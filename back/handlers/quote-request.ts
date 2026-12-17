import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';
import { normalizeEmail } from '../api/_lib/email.js';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody, reserveSharedRateLimit } from '../api/_lib/security.js';

const IP_LIMIT = { name: 'quote-request-ip', limit: 10, windowMs: 60 * 60_000 };
const EMAIL_LIMIT = { name: 'quote-request-email', limit: 5, windowMs: 24 * 60 * 60_000 };
const SOCIAL_NETWORKS = new Set(['instagram', 'facebook', 'tiktok', 'linkedin', 'youtube', 'whatsapp']);

interface QuoteRequest {
  submissionId: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  website: string;
  notes: string;
  referral: string;
  services: string[];
  marcas: { name: string; social: string[] }[];
}

function text(value: unknown, limit: number): string | null {
  if (value === undefined) return '';
  return typeof value === 'string' && value.length <= limit ? value.trim() : null;
}

function parseQuote(body: Record<string, unknown>): QuoteRequest | string {
  const { submissionId } = body;
  if (typeof submissionId !== 'string' || !/^[A-Za-z0-9]{32}$/.test(submissionId)) {
    return 'Invalid quote request reference.';
  }
  const name = text(body.name, 120);
  const email = normalizeEmail(body.email);
  const phone = text(body.phone, 40);
  if (!name || !email || !phone || !/^[+()\d.\s-]+$/.test(phone) || phone.replace(/\D/g, '').length < 5) {
    return 'Enter a name, a phone number, and a valid email address.';
  }

  const company = text(body.company, 160);
  const rawWebsite = text(body.website, 300);
  const notes = text(body.notes, 2_000);
  const referral = text(body.salesRepId, 120);
  if (company === null || rawWebsite === null || notes === null || referral === null) {
    return 'Company, website, notes or referral exceeds the permitted length.';
  }

  let website = '';
  if (rawWebsite) {
    try {
      const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(rawWebsite) ? rawWebsite : `https://${rawWebsite}`);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
      website = url.href;
    } catch {
      return 'Enter a valid website address.';
    }
  }

  if (!Array.isArray(body.services) || body.services.length < 1 || body.services.length > 50) {
    return 'Select between 1 and 50 services.';
  }
  const services = body.services.map((value: unknown) => text(value, 120));
  if (!services.every((value): value is string => Boolean(value))) return 'Invalid service selection.';

  const brands = body.marcas ?? [];
  if (!Array.isArray(brands) || brands.length > 10) return 'Enter up to 10 brands.';
  const marcas: QuoteRequest['marcas'] = [];
  for (const brand of brands) {
    if (!brand || typeof brand !== 'object' || Array.isArray(brand)) return 'Invalid brand.';
    const name = text(brand.name, 120);
    const social = brand.social;
    if (!name || !Array.isArray(social) || social.length > SOCIAL_NETWORKS.size ||
      !social.every((network: unknown) => typeof network === 'string' && SOCIAL_NETWORKS.has(network))) {
      return 'Invalid brand or social profile.';
    }
    marcas.push({ name, social: [...new Set<string>(social)] });
  }

  return { submissionId, name, email, phone, company, website, notes, referral, services: [...new Set(services)], marcas };
}

async function sendConfirmation(email: string, requestId: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return;

  try {
    const allowed = await reserveSharedRateLimit({
      name: 'send-email-recipient',
      limit: 3,
      windowMs: 24 * 60 * 60_000,
      keyOverride: email,
    });
    if (!allowed) return;

    const { error } = await new Resend(apiKey).emails.send({
      from: 'Ai Bora <geral@aibora.pt>',
      to: [email],
      subject: 'We received your quote request',
      text: `Thank you for contacting Ai Bora. Our team will review your request and get back to you. Your reference is ${requestId}.\n\nIf you did not request a quote, you can ignore this message.`,
    }, { idempotencyKey: `quote-confirmation/${requestId}` });
    if (error) console.error('[QuoteRequest] Confirmation could not be sent.');
  } catch {
    console.error('[QuoteRequest] Confirmation could not be sent.');
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, IP_LIMIT)) return;

  const quote = parseQuote(req.body);
  if (typeof quote === 'string') return res.status(400).json({ error: quote });
  if (!await checkSharedRateLimit(req, res, IP_LIMIT) ||
    !await checkSharedRateLimit(req, res, { ...EMAIL_LIMIT, keyOverride: quote.email })) return;

  try {
    const db = getFirebaseAdminDb();
    const request = db.collection('requests').doc(`sol-${quote.submissionId}`);
    const client = db.collection('clients').doc();
    const submissionHash = createHash('sha256').update(JSON.stringify(quote)).digest('hex');
    const timestamp = new Date().toISOString();
    const result = await db.runTransaction(async transaction => {
      const existing = await transaction.get(request);
      if (existing.exists) return existing.get('submissionHash') === submissionHash ? 'duplicate' : 'conflict';

      let salesRepId: string | undefined;
      if (/^[A-Za-z0-9_-]{1,120}$/.test(quote.referral)) {
        const rep = await transaction.get(db.collection('salesReps').doc(quote.referral));
        if (rep.get('active') === true) salesRepId = rep.id;
      }

      const contact = {
        name: quote.name, email: quote.email, source: 'Simulador',
        ...(quote.company && { company: quote.company }),
        ...(quote.website && { website: quote.website }),
        ...(salesRepId && { salesRepId }),
        createdAt: timestamp,
      };
      transaction.create(client, {
        ...contact, mobile: quote.phone, requestId: request.id, category: 'potential', stage: 'no_stage',
        totalBilled: 0, quoteCount: 0, quoteIds: [], proposalIds: [], invoiceIds: [], serviceIds: [],
        updatedAt: timestamp,
      });
      transaction.create(request, {
        ...contact, phone: quote.phone, clientId: client.id, status: 'pending', submissionHash,
        services: quote.services, marcas: quote.marcas, notes: quote.notes,
        ...(quote.referral && { referral: quote.referral }),
      });
      return 'created';
    });

    if (result === 'conflict') return res.status(409).json({ error: 'This quote reference is already in use.' });
    if (result === 'created') await sendConfirmation(quote.email, request.id);
    return res.status(result === 'created' ? 201 : 200).json({ success: true, requestId: request.id });
  } catch {
    console.error('[QuoteRequest] Could not record a quote request.');
    return res.status(500).json({ error: 'Could not save your request. Please try again.' });
  }
}
