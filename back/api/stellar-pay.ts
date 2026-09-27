import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { registerPollarUser, isPollarConfigured } from '../services/pollar.js';
import { applyCors, checkRateLimit, verifyFirebaseIdToken } from './_lib/security.js';

// Rate limit: payments move real funds. 10/min per IP is generous for
// legitimate clients and caps abuse of the endpoint.
const RATE_LIMIT = { name: 'stellar-pay', limit: 10, windowMs: 60_000 } as const;

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

const db = getFirestore();

const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RPC_URL = 'https://soroban-testnet.stellar.org';
const USDC_ISSUER = process.env.USDC_ISSUER || 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const USDC = new StellarSdk.Asset('USDC', USDC_ISSUER);

const VENDOR_SECRET = process.env.VENDOR_SECRET;
const VENDOR_PUBLIC = process.env.VENDOR_PUBLIC;
const PAYMENT_SPLITTER_CONTRACT =
  process.env.PAYMENT_SPLITTER_CONTRACT || 'CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P';
const USDC_CONTRACT_ID = process.env.USDC_CONTRACT_ID;

interface SplitResult {
  txHash: string;
  explorerUrl: string;
  contractId: string;
  adminAmount: string;
  collaboratorAmount: string;
  collaboratorAddress: string;
}

function isContractId(value: string | undefined): value is string {
  return !!value && StellarSdk.StrKey.isValidContract(value);
}

function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && StellarSdk.StrKey.isValidEd25519PublicKey(value);
}

async function executeSplit(
  admin: StellarSdk.Keypair,
  paymentId: string,
  amount: bigint,
  companyAddress: string,
  collaboratorAddress: string
): Promise<SplitResult> {
  const server = new StellarSdk.SorobanRpc.Server(RPC_URL);
  const account = await server.getAccount(admin.publicKey());
  const contract = new StellarSdk.Contract(PAYMENT_SPLITTER_CONTRACT);

  const createPayment = contract.call(
    'create_payment',
    StellarSdk.nativeToScVal(admin.publicKey(), { type: 'address' }),
    StellarSdk.nativeToScVal(paymentId, { type: 'string' }),
    StellarSdk.nativeToScVal(amount, { type: 'i128' }),
    StellarSdk.nativeToScVal(USDC_CONTRACT_ID as string, { type: 'address' }),
    StellarSdk.nativeToScVal(companyAddress, { type: 'address' }),
    StellarSdk.nativeToScVal(collaboratorAddress, { type: 'address' })
  );

  const executeSplitOp = contract.call(
    'execute_split',
    StellarSdk.nativeToScVal(admin.publicKey(), { type: 'address' }),
    StellarSdk.nativeToScVal(paymentId, { type: 'string' })
  );

  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(createPayment)
    .addOperation(executeSplitOp)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(admin);

  const sendResult = await server.sendTransaction(prepared);
  if (sendResult.status === 'ERROR') {
    throw new Error('PaymentSplitter submission failed');
  }

  const txHash = sendResult.hash;
  let result = await server.getTransaction(txHash);
  let attempts = 0;
  while (result.status === 'NOT_FOUND' && attempts < 30) {
    await new Promise((r) => setTimeout(r, 2000));
    result = await server.getTransaction(txHash);
    attempts++;
  }
  if (result.status !== 'SUCCESS') {
    throw new Error(`PaymentSplitter transaction ${result.status}`);
  }

  const adminAmount = (amount * 70n) / 100n;
  const collaboratorAmount = amount - adminAmount;

  return {
    txHash,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    contractId: PAYMENT_SPLITTER_CONTRACT,
    adminAmount: adminAmount.toString(),
    collaboratorAmount: collaboratorAmount.toString(),
    collaboratorAddress,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    applyCors(req, res);
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  applyCors(req, res);

  // SECURITY (Bloque 1 fix):
  // This endpoint previously trusted `amountEur` and `collaboratorAddress`
  // from the request body, letting anyone move USDC from the vendor wallet
  // to an address of their choosing. This is a PUBLIC payment page flow
  // (like a Stripe checkout link), so an internal API key cannot be used.
  // Instead, the destination and amount are now derived SERVER-SIDE from
  // Firestore and client-supplied values are ignored/rejected:
  //   - amount   -> invoices/{invoiceId}.totalAmount (if the invoice exists)
  //   - split destination -> invoices/{invoiceId}.collaboratorAddress
  // If the invoice does not exist in Firestore the request is rejected.
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  if (!VENDOR_SECRET || !VENDOR_PUBLIC) {
    return res.status(500).json({ error: 'Server configuration error' });
  }

  const { invoiceId, memo, collaboratorAddress } = req.body;

  if (!invoiceId) {
    return res.status(400).json({ error: 'invoiceId required' });
  }

  try {
    // -------------------------------------------------------------
    // SERVER-SIDE DERIVATION: load the invoice and derive amount and
    // split destination from Firestore, never from the request body.
    // -------------------------------------------------------------
    const invoiceSnap = await db.collection('invoices').doc(String(invoiceId)).get();
    if (!invoiceSnap.exists) {
      return res.status(404).json({ success: false, error: 'Invoice not found' });
    }
    const invoice = invoiceSnap.data() || {};

    // SECURITY (C1 Layer 2 — Authorization gate):
    // Verify that the caller is authorized to pay this invoice.
    // Only the invoice owner or admin can initiate payment.
    const session = await verifyFirebaseIdToken(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const invoiceClientId = invoice.clientId;
    const isOwner = session.uid === invoiceClientId || session.uid === `client:${invoiceClientId}`;
    const isAdmin = session.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You are not authorized to pay this invoice',
      });
    }

    const totalAmount = Number(invoice.totalAmount);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      return res.status(422).json({ success: false, error: 'Invoice has no valid totalAmount' });
    }
    const amountEur = totalAmount;

    // Split destination: only the address stored server-side is honored.
    // A client-supplied address is allowed ONLY if it matches the stored one;
    // any mismatch is a tamper signal and is rejected outright.
    const serverCollaborator =
      typeof invoice.collaboratorAddress === 'string' && isAccountId(invoice.collaboratorAddress)
        ? invoice.collaboratorAddress
        : null;
    if (collaboratorAddress && isAccountId(collaboratorAddress) && collaboratorAddress !== serverCollaborator) {
      return res.status(403).json({
        success: false,
        error: 'collaboratorAddress mismatch',
        message: 'Split destination is derived server-side and cannot be overridden.',
      });
    }

    const amount = Math.round(amountEur * 1e7);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Invalid amount' });
    }

    const server = new StellarSdk.Horizon.Server(HORIZON_URL);
    const admin = StellarSdk.Keypair.fromSecret(VENDOR_SECRET);
    const account = await server.loadAccount(admin.publicKey());

    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        StellarSdk.Operation.payment({
          destination: VENDOR_PUBLIC,
          asset: USDC,
          amount: String(amount),
        })
      )
      .addMemo(StellarSdk.Memo.text(String(memo || `AIBORA invoice ${invoiceId}`).slice(0, 28)))
      .setTimeout(60)
      .build();

    tx.sign(admin);

    const submit = await server.submitTransaction(tx);

    let split: SplitResult | null = null;
    let splitError: string | null = null;
    let pollarWallet: any = null;
    let pollarError: string | null = null;

    // Determine split destination: Pollar wallet (if configured and created), else server-stored collaborator, else company
    const collaboratorExternalId = typeof invoice.collaboratorExternalId === 'string' ? invoice.collaboratorExternalId : null;
    const collaboratorEmail = typeof invoice.collaboratorEmail === 'string' ? invoice.collaboratorEmail : null;
    const companyAddress = isAccountId(VENDOR_PUBLIC) ? VENDOR_PUBLIC : admin.publicKey();
    let splitDestination = serverCollaborator ?? companyAddress;

    // Pollar registration: if configured and collaborator has an external ID, register and get wallet
    if (isPollarConfigured() && collaboratorExternalId) {
      try {
        const registered = await registerPollarUser({
          externalId: collaboratorExternalId,
          email: collaboratorEmail ? collaboratorEmail : undefined,
        });
        pollarWallet = registered.walletAddress || null;

        // CRITICAL: If Pollar wallet was created, use it as the split destination.
        // This routes the 30% split to the collaborator's custodial Pollar wallet on Stellar.
        if (pollarWallet && isAccountId(pollarWallet)) {
          splitDestination = pollarWallet;
          console.log('✅ Pollar wallet registered:', pollarWallet);
        }
      } catch (error: any) {
        pollarError = error?.code || error?.message || 'Pollar registration failed';
        console.error('Pollar registration error:', error);
        // If Pollar registration fails, split destination remains the server-stored collaborator (fallback)
      }
    }

    // Execute split to the determined destination (Pollar wallet, if available; otherwise fallback)
    if (isContractId(USDC_CONTRACT_ID) && isContractId(PAYMENT_SPLITTER_CONTRACT)) {
      try {
        split = await executeSplit(admin, String(invoiceId), BigInt(amount), companyAddress, splitDestination);
        console.log('✅ PaymentSplitter split executed:', split.txHash);

        // Store Pollar wallet address on invoice if it was used for split
        if (pollarWallet && isAccountId(pollarWallet)) {
          await db.collection('invoices').doc(String(invoiceId)).update({
            pollarWalletAddress: pollarWallet,
            pollarSplitTxHash: split.txHash,
            pollarSplitExecutedAt: new Date().toISOString(),
          });
        }
      } catch (error: any) {
        splitError = error?.message || 'PaymentSplitter execution failed';
        console.error('PaymentSplitter error:', error);
      }
    } else {
      splitError = 'PaymentSplitter skipped: PAYMENT_SPLITTER_CONTRACT or USDC_CONTRACT_ID not configured';
    }

    return res.status(200).json({
      success: true,
      txHash: submit.hash,
      network: 'testnet',
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${submit.hash}`,
      split,
      splitError,
      pollar: {
        configured: isPollarConfigured(),
        wallet: pollarWallet,
        error: pollarError,
      },
    });
  } catch (error: any) {
    console.error('Stellar payment error:', error);
    const message = error?.response?.data?.extras?.result_codes
      ? JSON.stringify(error.response.data.extras.result_codes)
      : error.message;
    return res.status(500).json({ success: false, error: message });
  }
}
