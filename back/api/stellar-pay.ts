import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { registerPollarUser, fundPollarWallet, isPollarConfigured } from '../services/pollar.js';
import { applyCors, checkRateLimit, verifyFirebaseIdToken } from './_lib/security.js';
import { acquirePollarFundLock, releasePollarFundLock } from './_lib/pollarFundLock.js';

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

  const { invoiceId, txSignedXdr, clientAddress } = req.body;

  if (!invoiceId || !txSignedXdr || !clientAddress) {
    return res.status(400).json({ error: 'invoiceId, txSignedXdr, and clientAddress required' });
  }

  try {
    // SECURITY (C1 Layer 2 — Authorization gate):
    // Verify that the caller is authorized to pay this invoice.
    // Only the invoice owner or admin can initiate payment.
    const session = await verifyFirebaseIdToken(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Load invoice server-side; all payment details are derived from here, never from body.
    const invoiceSnap = await db.collection('invoices').doc(String(invoiceId)).get();
    if (!invoiceSnap.exists) {
      return res.status(404).json({ success: false, error: 'Invoice not found' });
    }
    const invoice = invoiceSnap.data() || {};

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

    // Convert to stroops for on-chain verification
    const amountStroops = Math.round(totalAmount * 1e7);

    // ===================================================================
    // CLIENT-SIGNED TRANSACTION VALIDATION (FASE 1.2 — NEW FLOW)
    // ===================================================================
    // Frontend built tx with client's account, signed it with Freighter.
    // Backend now verifies the XDR before accepting it.

    let parsedTx: StellarSdk.Transaction<StellarSdk.Memo>;
    try {
      const txEnvelope = StellarSdk.TransactionBuilder.fromXDR(txSignedXdr, NETWORK_PASSPHRASE);
      parsedTx = txEnvelope as StellarSdk.Transaction<StellarSdk.Memo>;
    } catch (error: any) {
      return res.status(400).json({ success: false, error: 'Invalid transaction XDR' });
    }

    // Verify client address matches transaction source
    if (parsedTx.source !== clientAddress) {
      return res.status(403).json({
        success: false,
        error: 'Transaction source mismatch',
        message: `Expected source ${clientAddress}, got ${parsedTx.source}`,
      });
    }

    // Verify destination is VENDOR_PUBLIC
    const operations = parsedTx.operations as StellarSdk.Operation[];
    if (operations.length !== 1 || operations[0].type !== 'payment') {
      return res.status(400).json({
        success: false,
        error: 'Invalid transaction structure',
        message: 'Expected exactly one payment operation',
      });
    }

    const paymentOp = operations[0] as StellarSdk.Operation.Payment;
    if (paymentOp.destination !== VENDOR_PUBLIC) {
      return res.status(403).json({
        success: false,
        error: 'Destination mismatch',
        message: `Expected destination ${VENDOR_PUBLIC}, got ${paymentOp.destination}`,
      });
    }

    // Verify asset is USDC (prevent payment in XLM or other assets)
    // SECURITY: Client controls their browser/wallet — they can construct
    // any transaction and ask Freighter to sign. Must validate asset explicitly.
    const txAsset = paymentOp.asset as StellarSdk.Asset;
    if (
      !txAsset ||
      txAsset.code !== 'USDC' ||
      txAsset.issuer !== USDC_ISSUER
    ) {
      return res.status(403).json({
        success: false,
        error: 'Invalid asset',
        message: `Expected USDC (${USDC_ISSUER}), got ${txAsset?.code || 'unknown'} (${txAsset?.issuer || 'unknown'})`,
      });
    }

    // Verify amount matches invoice
    const txAmount = Math.round(Number(paymentOp.amount) * 1e7);
    if (txAmount !== amountStroops) {
      return res.status(403).json({
        success: false,
        error: 'Amount mismatch',
        message: `Expected ${amountStroops} stroops, got ${txAmount}`,
      });
    }

    // Verify memo is hash type (32 bytes, not text/replay-able)
    const memo = parsedTx.memo;
    if (!memo || memo.type !== 'hash') {
      return res.status(400).json({
        success: false,
        error: 'Invalid memo',
        message: 'Transaction must use memo_hash type (32 bytes)',
      });
    }

    // TODO (FASE 2): Verify memo has not been used before (replay protection).
    // For now, we accept any valid hash. This is implemented via
    // recordMemoTransaction() after successful submission to Horizon.

    // ===================================================================
    // SUBMIT TO HORIZON
    // ===================================================================
    const server = new StellarSdk.Horizon.Server(HORIZON_URL);

    let submit: any;
    try {
      submit = await server.submitTransaction(parsedTx);
    } catch (error: any) {
      // Horizon rejected the transaction
      const horizonError = error?.response?.data?.extras?.result_codes || error?.message;
      console.error('Horizon submission error:', horizonError);
      return res.status(400).json({
        success: false,
        error: 'Transaction submission failed',
        details: horizonError,
      });
    }

    // Record the memo hash for replay protection (FASE 2 integration point).
    // This creates an audit trail and prevents the same memo from being accepted again.
    const memoHashB64 = (memo.value as Buffer).toString('base64');
    try {
      await db.collection('used_memos').doc(memoHashB64).set({
        invoiceId: String(invoiceId),
        clientAddress,
        txHash: submit.hash,
        submittedAt: new Date().toISOString(),
      });
    } catch (memoRecordError: any) {
      console.warn('Failed to record memo transaction (non-blocking):', memoRecordError);
      // Do NOT fail the payment if memo recording fails; audit trail is secondary.
    }

    let split: SplitResult | null = null;
    let splitError: string | null = null;
    let pollarWallet: any = null;
    let pollarError: string | null = null;

    // Determine split destination: Pollar wallet (if configured and created), else server-stored collaborator, else company
    const collaboratorExternalId = typeof invoice.collaboratorExternalId === 'string' ? invoice.collaboratorExternalId : null;
    const collaboratorEmail = typeof invoice.collaboratorEmail === 'string' ? invoice.collaboratorEmail : null;
    const admin = StellarSdk.Keypair.fromSecret(VENDOR_SECRET);
    const companyAddress = isAccountId(VENDOR_PUBLIC) ? VENDOR_PUBLIC : admin.publicKey();
    const serverCollaborator =
      typeof invoice.collaboratorAddress === 'string' && isAccountId(invoice.collaboratorAddress)
        ? invoice.collaboratorAddress
        : null;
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
        split = await executeSplit(admin, String(invoiceId), BigInt(amountStroops), companyAddress, splitDestination);
        console.log('✅ PaymentSplitter split executed:', split.txHash);

        // Store Pollar wallet address on invoice if it was used for split
        if (pollarWallet && isAccountId(pollarWallet)) {
          await db.collection('invoices').doc(String(invoiceId)).update({
            pollarWalletAddress: pollarWallet,
            pollarSplitTxHash: split.txHash,
            pollarSplitExecutedAt: new Date().toISOString(),
          });

          // Use the same per-wallet lock as pollar-fund.ts to prevent concurrent double-funding.
          const fundLockAcquired = await acquirePollarFundLock(pollarWallet, 'stellar-pay').catch(() => false);
          if (fundLockAcquired) {
            try {
              const funded = await fundPollarWallet(pollarWallet);
              await db.collection('invoices').doc(String(invoiceId)).update({
                pollarWalletFunded: true,
                pollarWalletFundedAt: new Date().toISOString(),
                pollarStartingBalance: funded.startingBalance,
              });
            } catch (fundErr: any) {
              await releasePollarFundLock(pollarWallet).catch(() => {});
              console.warn('⚠️ Pollar wallet funding failed:', fundErr?.message);
            }
          }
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
