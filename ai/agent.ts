import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, StrKey, TransactionBuilder, hash } from '@stellar/stellar-sdk';

const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const services = [
  { id: 'marketing-plan', price: '0.05' },
  { id: 'sales-script', price: '0.03' },
  { id: 'contract-draft', price: '0.10' },
];

function readConfiguration() {
  const clientSecret = process.env.CLIENT_SECRET?.trim();
  if (!clientSecret || !StrKey.isValidEd25519SecretSeed(clientSecret)) {
    throw new Error('Set CLIENT_SECRET to a valid Stellar testnet account secret.');
  }

  const vendorPublic = process.env.VENDOR_PUBLIC?.trim();
  if (!vendorPublic || !StrKey.isValidEd25519PublicKey(vendorPublic)) {
    throw new Error('Set VENDOR_PUBLIC to the vendor’s Stellar testnet account address.');
  }

  const payer = Keypair.fromSecret(clientSecret);
  if (payer.publicKey() === vendorPublic) {
    throw new Error('CLIENT_SECRET and VENDOR_PUBLIC must identify different accounts.');
  }

  const apiUrl = process.env.API_URL?.trim();
  if (!apiUrl) throw new Error('Set API_URL to the AI BORA backend origin.');
  const verifyUrl = new URL('/api/verify-payment', apiUrl);
  if (verifyUrl.protocol !== 'https:' && verifyUrl.protocol !== 'http:') {
    throw new Error('API_URL must use HTTP or HTTPS.');
  }

  return { payer, vendorPublic, verifyUrl };
}

async function payForService(
  { id, price }: (typeof services)[number],
  { payer, vendorPublic, verifyUrl }: ReturnType<typeof readConfiguration>,
) {
  const orderId = randomUUID();
  const account = await horizon.loadAccount(payer.publicKey());
  const transaction = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: vendorPublic, asset: Asset.native(), amount: price }))
    .addMemo(Memo.hash(hash(Buffer.from(`AI-BORA:${id}:${orderId}`))))
    .setTimeout(30)
    .build();

  transaction.sign(payer);
  const result = await horizon.submitTransaction(transaction);
  console.log(`${id}: submitted ${price} XLM to Stellar testnet. Transaction ${result.hash}, order ${orderId}.`);

  const verification = await fetch(verifyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serviceId: id, orderId, txHash: result.hash }),
    signal: AbortSignal.timeout(30_000),
  });
  const body: { success?: boolean } | null = await verification.json().catch(() => null);
  if (!verification.ok || body?.success !== true) {
    throw new Error(`Verification failed (HTTP ${verification.status}) for transaction ${result.hash}.`);
  }

  console.log(`${id}: payment verified.`);
}

async function main() {
  const config = readConfiguration();
  for (const service of services) {
    await payForService(service, config);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Agent payment failed.');
  process.exitCode = 1;
});
