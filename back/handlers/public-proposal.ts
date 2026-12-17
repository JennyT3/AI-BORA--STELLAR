import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Timestamp, type DocumentData } from 'firebase-admin/firestore';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody } from '../api/_lib/security.js';

const RATE_LIMIT = { name: 'public-proposal', limit: 30, windowMs: 60_000 };
const TEN_DAYS = 10 * 24 * 60 * 60 * 1000;
const RESPONSE_STATUS = { yes: 'accepted', not: 'declined', reschedule: 'pending' } as const;
type ProposalResponse = keyof typeof RESPONSE_STATUS;

function isResponse(value: unknown): value is ProposalResponse {
  return typeof value === 'string' && Object.hasOwn(RESPONSE_STATUS, value);
}

function dateMillis(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function expiration(proposal: DocumentData): number {
  return proposal.validUntil == null
    ? dateMillis(proposal.createdAt) + TEN_DAYS
    : dateMillis(proposal.validUntil);
}

function services(proposal: DocumentData): string[] {
  if (!Array.isArray(proposal.services)) return [];
  const names = proposal.services.map((service) => typeof service === 'string' ? service : service?.name);
  return names.filter((name): name is string => typeof name === 'string' && name.length > 0).slice(0, 100);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, RATE_LIMIT)) return;
  res.setHeader('Cache-Control', 'no-store');

  const { token } = req.body;
  const response: unknown = req.body.response;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
    return res.status(404).json({ error: 'Proposal not found' });
  }
  if (response !== undefined && !isResponse(response)) {
    return res.status(400).json({ error: 'Invalid proposal response' });
  }
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;

  try {
    const db = getFirebaseAdminDb();
    const matches = await db.collection('proposals').where('accessToken', '==', token).limit(1).get();
    const snapshot = matches.docs[0];
    if (!snapshot) return res.status(404).json({ error: 'Proposal not found' });

    const proposal = snapshot.data();
    const validUntil = expiration(proposal);
    if (!Number.isFinite(validUntil) || validUntil <= Date.now()) {
      return res.status(410).json({ error: 'Proposal expired' });
    }

    if (response === undefined) {
      return res.status(200).json({
        proposal: {
          id: snapshot.id,
          client: typeof proposal.client === 'string' ? proposal.client : '',
          company: typeof proposal.company === 'string' ? proposal.company : undefined,
          amount: typeof proposal.amount === 'number' ? proposal.amount : undefined,
          total: typeof proposal.total === 'number' ? proposal.total : undefined,
          services: services(proposal),
          response: isResponse(proposal.response) ? proposal.response : undefined,
          validUntil: new Date(validUntil).toISOString(),
        },
      });
    }

    const result = await db.runTransaction(async (transaction) => {
      const current = (await transaction.get(snapshot.ref)).data();
      if (!current || current.accessToken !== token) return 'missing';
      const expiresAt = expiration(current);
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return 'expired';
      if (current.response) return current.response === response ? 'saved' : 'already-answered';

      const clientId = typeof current.clientId === 'string' ? current.clientId : '';
      const client = clientId && !clientId.includes('/')
        ? await transaction.get(db.collection('clients').doc(clientId))
        : null;

      const now = new Date().toISOString();
      transaction.update(snapshot.ref, {
        response,
        status: RESPONSE_STATUS[response],
        responseDate: now,
        updatedAt: now,
      });

      if (client?.exists) {
        const data = client.data();
        transaction.update(client.ref, {
          response,
          responseDate: now,
          updatedAt: now,
          ...(response === 'yes' && data?.category !== 'active' && { category: 'client', stage: 'start' }),
          ...(response === 'not' && { category: 'not_interested', notInterested: true }),
        });
        if (response === 'yes') {
          for (const name of services(current)) {
            transaction.create(db.collection('tasks').doc(), {
              title: name,
              serviceName: name,
              description: '',
              status: 'available',
              periodicidade: 'one_time',
              clientId,
              clientName: current.client ?? '',
              clientEmail: data?.email ?? '',
              proposalId: snapshot.id,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }

      return 'saved';
    });

    if (result === 'missing') return res.status(404).json({ error: 'Proposal not found' });
    if (result === 'expired') return res.status(410).json({ error: 'Proposal expired' });
    if (result === 'already-answered') return res.status(409).json({ error: 'A response is already recorded' });
    return res.status(200).json({ success: true, response });
  } catch (error) {
    console.error('[PublicProposal] Could not process proposal:', error);
    return res.status(500).json({ error: 'Could not process proposal' });
  }
}
