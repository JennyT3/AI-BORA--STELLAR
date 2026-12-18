import { db, auth } from './firebase';
import { collection, doc, setDoc, getDoc, updateDoc, query, where, getDocs, orderBy, limit } from 'firebase/firestore';
import { generateCommission } from './commissions';
import { generateId } from '../lib/ids';

const IVA_RATE = 0.23;
const PAYMENT_DAYS = 15;
const STROOPS = 10_000_000;

export type InvoiceCurrency = 'EUR' | 'USD';

export interface ServiceInvoice {
  name: string;
  description?: string;
  price: number;
}

export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  clientEmail?: string;
  clientTaxId?: string;
  clientAddress?: string;
  clientCompany?: string;
  services: ServiceInvoice[];
  /** Amounts are in the invoice billing currency. Legacy invoices without currency are USD. */
  subtotalAmount: number;
  vatAmount: number;
  totalAmount: number;
  currency?: InvoiceCurrency;
  /** Billing amount in EUR (present for EUR invoices). */
  amountEUR?: number;
  /** Settlement amount in USDC (1:1 USD). */
  amountUSDC?: number;
  /** Stored EUR/USD rate used to derive amountUSDC. */
  exchangeRate?: number;
  /** ISO timestamp of the exchange rate quote used at invoice creation. */
  rateTimestamp?: string;
  rateSource?: string;
  dataEmissao: Date;
  dueDate: Date;
  status: 'pending' | 'paid' | 'overdue' | 'cancelled';
  paymentDate?: Date;
  paymentMethod?: string;
  salesRepId?: string;
  proposalId?: string;
  taskId?: string;
  createdAt: Date;
  updatedAt?: Date;
}

export function getInvoiceCurrency(invoice: Pick<Invoice, 'currency'>): InvoiceCurrency {
  return invoice.currency === 'EUR' ? 'EUR' : 'USD';
}

export function getInvoiceUsdcAmount(invoice: Pick<Invoice, 'amountUSDC' | 'totalAmount'>): number {
  return typeof invoice.amountUSDC === 'number' && Number.isFinite(invoice.amountUSDC)
    ? invoice.amountUSDC
    : invoice.totalAmount;
}

async function fetchEurUsdRate(): Promise<{ rate: number; timestamp: string; source?: string }> {
  const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/exchange-rate?from=EUR&to=USD`);
  const result = await response.json().catch(() => null) as {
    rate?: unknown;
    timestamp?: unknown;
    source?: unknown;
    error?: unknown;
  } | null;
  if (!response.ok) {
    throw new Error(typeof result?.error === 'string' ? result.error : 'Could not fetch the EUR/USD exchange rate.');
  }
  const rate = typeof result?.rate === 'number' ? result.rate : Number(result?.rate);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('Exchange rate service returned an invalid EUR/USD rate.');
  }
  const timestamp = typeof result?.timestamp === 'string' && Number.isFinite(Date.parse(result.timestamp))
    ? result.timestamp
    : new Date().toISOString();
  const source = typeof result?.source === 'string' ? result.source : undefined;
  return { rate, timestamp, ...(source ? { source } : {}) };
}

function eurToUsdcStroops(amountEur: number, rate: number): number {
  const stroops = Math.round(amountEur * rate * STROOPS);
  if (!Number.isSafeInteger(stroops) || stroops <= 0) {
    throw new Error('The converted USDC amount is outside the supported range.');
  }
  return stroops;
}

export async function generateInvoiceNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const q = query(
    collection(db, 'invoices'),
    where('number', '>=', `F-${year}-000000`),
    where('number', '<=', `F-${year}-999999`),
    orderBy('number', 'desc'),
    limit(1)
  );
  
  const snap = await getDocs(q);
  let nextNum = 1;
  
  if (!snap.empty) {
    const lastNumber = snap.docs[0].data().number;
    const match = lastNumber.match(/F-(\d{4})-(\d{6})/);
    if (match) {
      const lastYear = parseInt(match[1]);
      if (lastYear === year) {
        nextNum = parseInt(match[2]) + 1;
      }
    }
  }
  
  return `F-${year}-${nextNum.toString().padStart(6, '0')}`;
}

export async function createInvoice(data: {
  clientId: string;
  clientName: string;
  clientEmail?: string;
  clientTaxId?: string;
  clientAddress?: string;
  clientCompany?: string;
  services: ServiceInvoice[];
  salesRepId?: string;
  proposalId?: string;
  taskId?: string;
  currency?: InvoiceCurrency;
}): Promise<string> {
  if (!Array.isArray(data.services) || !data.services.length || data.services.some(service =>
    !service || typeof service.name !== 'string' || !service.name.trim() ||
    typeof service.price !== 'number' || !Number.isFinite(service.price) || service.price <= 0
  )) {
    throw new Error('Add at least one service with a name and a positive price.');
  }

  const currency: InvoiceCurrency = data.currency ?? 'EUR';
  if (currency !== 'EUR' && currency !== 'USD') {
    throw new Error('Unsupported invoice currency.');
  }

  const subtotalAmount = data.services.reduce((sum, s) => sum + s.price, 0);
  const vatAmount = subtotalAmount * IVA_RATE;
  const totalAmount = subtotalAmount + vatAmount;
  if (!Number.isSafeInteger(Math.round(totalAmount * 10_000_000)) || Math.round(totalAmount * 10_000_000) <= 0) {
    throw new Error('The invoice amount is outside the supported range.');
  }

  const number = await generateInvoiceNumber();
  const dataEmissao = new Date();
  const dueDate = new Date(Date.now() + PAYMENT_DAYS * 24 * 60 * 60 * 1000);
  const createdAt = new Date();

  let currencyFields: Pick<Invoice,
    'currency' | 'amountEUR' | 'amountUSDC' | 'exchangeRate' | 'rateTimestamp' | 'rateSource'
  >;
  if (currency === 'EUR') {
    const quote = await fetchEurUsdRate();
    currencyFields = {
      currency,
      amountEUR: totalAmount,
      amountUSDC: eurToUsdcStroops(totalAmount, quote.rate) / STROOPS,
      exchangeRate: quote.rate,
      rateTimestamp: quote.timestamp,
      ...(quote.source ? { rateSource: quote.source } : {}),
    };
  } else {
    // USD invoices keep the historical 1:1 USD/USDC settlement amount.
    currencyFields = {
      currency,
      amountUSDC: totalAmount,
      exchangeRate: 1,
      rateTimestamp: createdAt.toISOString(),
      rateSource: 'usd-usdc-peg',
    };
  }
  
  const id = 'fat-' + generateId();
  
  const invoice: Omit<Invoice, 'id'> & { createdBy?: string } = {
    number,
    clientId: data.clientId,
    clientName: data.clientName,
    clientEmail: data.clientEmail,
    clientTaxId: data.clientTaxId,
    clientAddress: data.clientAddress,
    clientCompany: data.clientCompany,
    services: data.services.map(({ name, price, description }) => ({
      name: name.trim(),
      price,
      ...(description !== undefined ? { description } : {}),
    })),
    subtotalAmount,
    vatAmount,
    totalAmount,
    ...currencyFields,
    dataEmissao,
    dueDate,
    status: 'pending',
    salesRepId: data.salesRepId,
    proposalId: data.proposalId,
    taskId: data.taskId,
    createdAt: new Date(),
    ...(auth.currentUser?.uid ? { createdBy: auth.currentUser.uid } : {}),
  };
  
  await setDoc(doc(db, 'invoices', id), Object.fromEntries(
    Object.entries(invoice).filter(([, value]) => value !== undefined),
  ));
  return id;
}

export async function getInvoice(id: string): Promise<Invoice | null> {
  const docSnap = await getDoc(doc(db, 'invoices', id));
  if (docSnap.exists()) {
    return { id: docSnap.id, ...docSnap.data() } as any;
  }
  return null;
}

export async function updateInvoice(id: string, data: Partial<Invoice>): Promise<void> {
  await updateDoc(doc(db, 'invoices', id), {
    ...data,
    updatedAt: new Date()
  });
}

export async function listAllInvoices(filters?: {
  status?: string;
  clientId?: string;
  startDate?: Date;
  endDate?: Date;
}): Promise<Invoice[]> {
  let q = query(collection(db, 'invoices'), orderBy('dataEmissao', 'desc'));
  const snap = await getDocs(q);
  let invoices = snap.docs.map(d => ({ id: d.id, ...d.data() } as any));
  
  if (filters?.status) {
    invoices = invoices.filter(f => f.status === filters.status);
  }
  if (filters?.clientId) {
    invoices = invoices.filter(f => f.clientId === filters.clientId);
  }
  if (filters?.startDate) {
    invoices = invoices.filter(f => new Date(f.dataEmissao) >= filters.startDate!);
  }
  if (filters?.endDate) {
    invoices = invoices.filter(f => new Date(f.dataEmissao) <= filters.endDate!);
  }
  
  return invoices;
}

export async function listInvoicesByClient(clientId: string): Promise<Invoice[]> {
  const q = query(collection(db, 'invoices'), where('clientId', '==', clientId), orderBy('dataEmissao', 'desc'));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as any));
}

export async function payInvoice(
  id: string, 
  paymentMethod: string,
  commissionData?: { salesRepId?: string; collaboratorId?: string }
): Promise<void> {
  const invoice = await getInvoice(id);
  if (!invoice) return;
  
  await updateDoc(doc(db, 'invoices', id), {
    status: 'paid',
    paymentDate: new Date(),
    paymentMethod,
    updatedAt: new Date()
  });
  
  if (commissionData && (commissionData.salesRepId || commissionData.collaboratorId)) {
    await generateCommission(id, {
      saleAmount: invoice.subtotalAmount,
      salesRepId: commissionData.salesRepId,
      collaboratorId: commissionData.collaboratorId
    });
  }
}

export async function checkAndSendReminders(): Promise<void> {
  const today = new Date();
  const q = query(collection(db, 'invoices'), where('status', '==', 'pending'));
  const snap = await getDocs(q);
  const invoices = snap.docs.map(d => ({ id: d.id, ...d.data() } as Invoice));
  
  for (const invoice of invoices) {
    const dueDate = new Date(invoice.dueDate);
    const diffDays = Math.floor((dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    
    if (diffDays === 7 || diffDays === 12 || diffDays === 15) {
      console.log(`📧 Invoice ${invoice.number}: reminder ${diffDays} days before due date`);
    }
  }
}

export async function processPayment(invoiceId: string): Promise<void> {
  const invoice = await getInvoice(invoiceId);
  if (!invoice || invoice.status !== 'paid') return;
  
  if (invoice.salesRepId) {
    console.log(`💰 Processing commission for sales rep ${invoice.salesRepId}`);
  }
}

/**
 * Totals are USDC settlement equivalents. Invoices store totalAmount in their
 * billing currency (EUR or USD) and amountUSDC in USDC; legacy invoices without
 * amountUSDC are treated as USD.
 */
export function calculateInvoiceStats(invoices: Invoice[]): {
  totalPending: number;
  totalPaid: number;
  totalOverdue: number;
  grandTotal: number;
  countPending: number;
  paidCount: number;
  countOverdue: number;
} {
  const today = new Date();
  
  let totalPending = 0;
  let totalPaid = 0;
  let totalOverdue = 0;
  let countPending = 0;
  let paidCount = 0;
  let countOverdue = 0;
  
  for (const f of invoices) {
    if (f.status === 'paid') {
      totalPaid += getInvoiceUsdcAmount(f);
      paidCount++;
    } else if (f.status === 'pending') {
      const dueDate = new Date(f.dueDate);
      if (dueDate < today) {
        totalOverdue += getInvoiceUsdcAmount(f);
        countOverdue++;
      } else {
        totalPending += getInvoiceUsdcAmount(f);
        countPending++;
      }
    }
  }
  
  return {
    totalPending,
    totalPaid,
    totalOverdue,
    grandTotal: totalPending + totalPaid + totalOverdue,
    countPending,
    paidCount,
    countOverdue
  };
}
