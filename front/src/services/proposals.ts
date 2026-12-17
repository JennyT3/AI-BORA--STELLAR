import { collection, doc, setDoc, getDoc, updateDoc, deleteDoc, query, where, getDocs, orderBy, limit } from 'firebase/firestore';
import { isFirebaseConfigured } from '../config/firebase';
import { generateAccessToken, generateId } from '../lib/ids';

const DEMO_STORAGE_KEY = 'aibora_proposals_demo';

async function getProposalDb() {
  return isFirebaseConfigured ? (await import('./firebase')).db : null;
}

const getDemoStorage = (): Record<string, any> => {
  try {
    const stored = localStorage.getItem(DEMO_STORAGE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
};

const saveToDemoStorage = (proposals: Record<string, any>) => {
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(proposals));
};

export interface Proposal {
  id: string;
  accessToken?: string;
  client: string;
  email?: string;
  phone?: string;
  company?: string;
  website?: string;
  taxId?: string;
  address?: string;
  services?: string[];
  marcas?: { id?: string; name: string; social: string[]; services?: string[] }[];
  total?: number;
  amount?: number;
  quoteNumber?: string;
  descontoPercent?: number;
  discountAmount?: number;
  status?: string;
  response?: "yes" | "not" | "reschedule";
  sentAt?: string;
  responseDate?: string;
  sentBy?: string;
  respondedBy?: string;
  updatedBy?: string;
  updatedAt?: string;
  createdBy?: string;
  createdAt?: string;
  validUntil?: string;
  clientId?: string;
  salesRepId?: string;
  expiryDate?: string;
  pdfHash?: string;
  anchorTxHash?: string;
  anchoredAt?: string;
  subtotal?: number;
  vat?: number;
  desconto?: number;
  social?: { name: string; social: string[] }[];
}

export class ProposalExpiredError extends Error {
  constructor() {
    super('This proposal has expired.');
  }
}

export function isProposalExpired(proposal: Proposal): boolean {
  if (proposal.validUntil) return !(Date.parse(proposal.validUntil) > Date.now());
  if (!proposal.accessToken) return false;

  // Older token links can use the creation date when no explicit cutoff was stored.
  const createdAt = Date.parse(proposal.createdAt ?? '');
  return !(createdAt + 10 * 24 * 60 * 60 * 1000 > Date.now());
}

export async function createProposal(data: Partial<Proposal>): Promise<string> {
  const id = generateId();
  const accessToken = generateAccessToken();
  const docData = {
    ...data,
    accessToken,
    createdAt: new Date().toISOString(),
    validUntil: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString()
  };

  const db = await getProposalDb();
  if (db) {
    const { auth } = await import('./firebase');
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in with a staff account to create a proposal.');
    await setDoc(doc(db, 'proposals', id), { ...docData, createdBy: user.uid });
  } else {
    const storage = getDemoStorage();
    storage[id] = docData;
    saveToDemoStorage(storage);
    console.log('[Demo] Proposal saved locally:', id);
  }
  return id;
}

export async function getProposalByToken(token: string): Promise<Proposal | null> {
  if (isFirebaseConfigured) {
    const response = await requestPublicProposal({ token });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Could not load this proposal.');
    const result: { proposal: Proposal } = await response.json();
    return result.proposal;
  }

  const found = Object.entries(getDemoStorage()).find(([, value]) => value.accessToken === token);
  if (!found) return null;
  const proposal = { ...found[1], id: found[0] } as Proposal;
  if (isProposalExpired(proposal)) throw new ProposalExpiredError();
  return proposal;
}

async function requestPublicProposal(data: { token: string; response?: Proposal['response'] }) {
  const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/public-proposal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (response.status === 410) throw new ProposalExpiredError();
  return response;
}

export async function submitProposalResponse(
  token: string,
  proposalId: string,
  choice: NonNullable<Proposal['response']>,
): Promise<void> {
  if (isFirebaseConfigured) {
    const response = await requestPublicProposal({ token, response: choice });
    if (response.status === 409) throw new Error('This proposal already has a response. Reload to see it.');
    if (!response.ok) throw new Error('Could not save your response. Please try again.');
    return;
  }

  await updateProposal(proposalId, {
    response: choice,
    responseDate: new Date().toISOString(),
    status: choice === 'yes' ? 'accepted' : choice === 'not' ? 'declined' : 'pending',
  });
}

export async function getProposal(id: string): Promise<Proposal | null> {
  const db = await getProposalDb();
  if (db) {
    const docSnap = await getDoc(doc(db, 'proposals', id));
    if (docSnap.exists()) {
      return { id: docSnap.id, ...docSnap.data() } as Proposal;
    }
  } else {
    const storage = getDemoStorage();
    if (storage[id]) return { id, ...storage[id] } as Proposal;
  }
  return null;
}

export async function updateProposal(id: string, data: Partial<Proposal>): Promise<void> {
  const updateData = { ...data, updatedAt: new Date().toISOString() };
  const db = await getProposalDb();
  if (db) {
    await updateDoc(doc(db, 'proposals', id), updateData);
  } else {
    const storage = getDemoStorage();
    storage[id] = { ...storage[id], ...updateData };
    saveToDemoStorage(storage);
  }
}

export async function deleteProposal(id: string): Promise<void> {
  const db = await getProposalDb();
  if (db) {
    await deleteDoc(doc(db, 'proposals', id));
  } else {
    const storage = getDemoStorage();
    delete storage[id];
    saveToDemoStorage(storage);
  }
}

export async function listProposals(limitNum = 100): Promise<Proposal[]> {
  const db = await getProposalDb();
  if (db) {
    const q = query(collection(db, 'proposals'), orderBy('createdAt', 'desc'), limit(limitNum));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ id: d.id, ...d.data() } as Proposal));
  } else {
    const storage = getDemoStorage();
    return Object.entries(storage).map(([id, data]) => ({ id, ...data } as Proposal)).slice(0, limitNum);
  }
}

export async function listProposalsBySalesRep(salesRepId: string): Promise<Proposal[]> {
  const db = await getProposalDb();
  if (db) {
    const q = query(collection(db, 'proposals'), where('salesRepId', '==', salesRepId), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ id: d.id, ...d.data() } as Proposal));
  } else {
    const storage = getDemoStorage();
    return Object.entries(storage).filter(([_, v]: any) => v.salesRepId === salesRepId).map(([id, data]) => ({ id, ...data } as Proposal));
  }
}

export async function listProposalsByClient(clientId: string): Promise<Proposal[]> {
  const db = await getProposalDb();
  if (db) {
    const q = query(collection(db, 'proposals'), where('clientId', '==', clientId), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ id: d.id, ...d.data() } as Proposal));
  } else {
    const storage = getDemoStorage();
    return Object.entries(storage).filter(([_, v]: any) => v.clientId === clientId).map(([id, data]) => ({ id, ...data } as Proposal));
  }
}
