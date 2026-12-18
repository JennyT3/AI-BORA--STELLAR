import { auth, db } from './firebase';
import { generateId } from '../lib/ids';
import { collection, doc, setDoc, query, where, getDocs, updateDoc } from 'firebase/firestore';

export interface Commission {
  id: string;
  invoiceId: string;
  salesRepId?: string;
  collaboratorId?: string;
  saleAmount: number;
  salesRepPercentage: number;
  collaboratorPercentage: number;
  salesRepAmount: number;
  collaboratorAmount: number;
  status: 'pending' | 'paid';
  createdAt: Date;
}

export function calculateCommissions(saleAmount: number, _typeService?: string) {
  // Logic standard
  const salesRepPercentage = 10;
  const collaboratorPercentage = 60;
  
  return {
    salesRepAmount: saleAmount * (salesRepPercentage / 100),
    collaboratorAmount: saleAmount * (collaboratorPercentage / 100),
    salesRepPercentage,
    collaboratorPercentage
  };
}

export async function generateCommission(
  invoiceId: string, 
  saleData: {
    saleAmount: number;
    salesRepId?: string;
    collaboratorId?: string;
  }
): Promise<string> {
  const percentuais = calculateCommissions(saleData.saleAmount);
  
  const id = 'com-' + generateId();
  
  const commission: Omit<Commission, 'id'> = {
    invoiceId,
    salesRepId: saleData.salesRepId,
    collaboratorId: saleData.collaboratorId,
    saleAmount: saleData.saleAmount,
    salesRepPercentage: percentuais.salesRepPercentage,
    collaboratorPercentage: percentuais.collaboratorPercentage,
    salesRepAmount: percentuais.salesRepAmount,
    collaboratorAmount: percentuais.collaboratorAmount,
    status: 'pending',
    createdAt: new Date()
  };
  
  await setDoc(doc(db, 'commissions', id), commission);
  return id;
}

export async function getCommissions(userId: string, type: 'salesRep' | 'collaborator'): Promise<Commission[]> {
  const queryField = type === 'salesRep' ? 'salesRepId' : 'colaboradorId';
  const q = query(collection(db, 'commissions'), where(queryField, '==', userId));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as Commission));
}

export async function markCommissionPaid(id: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in as an admin to approve commission payouts.');
  }
  const approvedAt = new Date().toISOString();
  await updateDoc(doc(db, 'commissions', id), {
    status: 'paid',
    approvedBy: user.uid,
    approvedAt,
  });

  // Record the payout approval in the backend audit log as well.
  const token = await user.getIdToken();
  const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/commission-approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify({ commissionId: id }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error || 'Could not record commission approval audit log.');
  }
}
