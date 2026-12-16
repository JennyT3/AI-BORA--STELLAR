import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';

const RPC_URL = 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
const CONTRACT_ID = process.env.PROPOSAL_REGISTRY_CONTRACT || 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';

const SERVER_SECRET = process.env.VENDOR_SECRET || process.env.STELLAR_ADMIN_SECRET;
const SERVER_PUBLIC = process.env.VENDOR_PUBLIC || process.env.STELLAR_ADMIN_PUBLIC;
const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY;

const ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:4173',
  'https://ai-bora-stellar.vercel.app',
  'https://ai-bora-staging.vercel.app',
];

interface SignRequest {
  proposalId?: string;
  clientEmail?: string;
  pdfHash?: string;
  amount?: number;
  operation?: 'store_proposal';
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return ALLOWED_ORIGINS.includes(origin);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const origin = req.headers.origin;
  if (isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin || '');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  if (!INTERNAL_API_KEY) {
    return res.status(503).json({ error: 'Endpoint disabled' });
  }
  const providedKey = req.headers['x-api-key'] as string | undefined;
  if (!providedKey || providedKey !== INTERNAL_API_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!SERVER_SECRET || !SERVER_SECRET.startsWith('S')) {
    return res.status(500).json({ error: 'Server configuration error' });
  }
  if (!SERVER_PUBLIC || !SERVER_PUBLIC.startsWith('G')) {
    return res.status(500).json({ error: 'Server configuration error' });
  }

  const body: SignRequest = req.body;

  try {
    const server = new StellarSdk.SorobanRpc.Server(RPC_URL);
    const keypair = StellarSdk.Keypair.fromSecret(SERVER_SECRET);
    const publicKey = keypair.publicKey();

    let account: StellarSdk.Account;
    try {
      account = await server.getAccount(publicKey);
    } catch (e: any) {
      return res.status(500).json({
        error: 'Account not found',
        message: 'Server account not funded.',
        publicKey,
      });
    }

    const operation = body.operation || 'store_proposal';

    if (operation !== 'store_proposal') {
      return res.status(400).json({ error: 'Unknown operation', supported: ['store_proposal'] });
    }

    if (!body.proposalId || !body.clientEmail || !body.pdfHash || body.amount === undefined) {
      return res.status(400).json({
        error: 'Missing parameters',
        required: ['proposalId', 'clientEmail', 'pdfHash', 'amount'],
      });
    }

    if (body.amount <= 0 || isNaN(body.amount)) {
      return res.status(400).json({ error: 'Invalid amount' });
    }

    const clientEmail = String(body.clientEmail).trim();
    if (!clientEmail.includes('@')) {
      return res.status(400).json({ error: 'Invalid clientEmail' });
    }

    const pdfHash = String(body.pdfHash).trim();
    if (!pdfHash || !/^[0-9a-fA-F]{32,128}$/.test(pdfHash.replace(/^0x/, ''))) {
      return res.status(400).json({ error: 'Invalid pdfHash (expect SHA-256 hex)' });
    }

    const contract = new StellarSdk.Contract(CONTRACT_ID);
    const hashBytes = hexToBytes(pdfHash);
    if (hashBytes.length !== 32) {
      return res.status(400).json({ error: 'pdfHash must be 32 bytes' });
    }

    const operationCall = contract.call(
      'store_proposal',
      StellarSdk.nativeToScVal(publicKey, { type: 'address' }),
      StellarSdk.nativeToScVal(body.proposalId, { type: 'string' }),
      StellarSdk.nativeToScVal(clientEmail, { type: 'string' }),
      StellarSdk.nativeToScVal(hashBytes, { type: 'bytes' }),
      StellarSdk.nativeToScVal(BigInt(Math.round(body.amount * 1000000)), { type: 'i128' }),
    );

    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(operationCall)
      .setTimeout(60)
      .build();

    const simulated = await server.simulateTransaction(tx);
    if ('error' in simulated) {
      return res.status(400).json({ error: 'Transaction simulation failed', details: simulated.error });
    }

    const prepared = await server.prepareTransaction(tx);
    prepared.sign(keypair);

    const sendResult = await server.sendTransaction(prepared);
    if (sendResult.status === 'ERROR') {
      return res.status(500).json({ error: 'Transaction submission failed', details: sendResult.errorResult });
    }

    const txHash = sendResult.hash;

    let finalResult = await server.getTransaction(txHash);
    let attempts = 0;
    while (finalResult.status === 'NOT_FOUND' && attempts < 30) {
      await new Promise(r => setTimeout(r, 2000));
      finalResult = await server.getTransaction(txHash);
      attempts++;
    }

    if (finalResult.status !== 'SUCCESS') {
      return res.status(500).json({ error: 'Transaction failed', status: finalResult.status, txHash });
    }

    return res.status(200).json({
      success: true,
      txHash,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
      status: finalResult.status,
      signer: publicKey.slice(0, 10) + '...',
    });
  } catch (error: any) {
    const safeMessage = error.message?.includes('secret') ? 'Internal server error' : error.message;
    return res.status(500).json({ error: 'Transaction processing failed', message: safeMessage });
  }
}

function hexToBytes(hex: string): Uint8Array {
  const cleanHex = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = new Uint8Array(cleanHex.length / 2);
  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes[i / 2] = parseInt(cleanHex.substring(i, i + 2), 16);
  }
  return bytes;
}
