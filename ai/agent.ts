// AI BORA Autonomous Agent v4.0
// Direct Stellar payment + on-chain AgentRegistry self-registration
// Run: npx tsx agent.ts

import dotenv from 'dotenv';
dotenv.config();

import {
  Keypair,
  Horizon,
  TransactionBuilder,
  Operation,
  Networks,
  Asset,
  BASE_FEE,
  Memo,
  hash,
  Contract,
  SorobanRpc,
  nativeToScVal,
  Address,
  xdr,
} from '@stellar/stellar-sdk';

const HORIZON_URL = process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
const RPC_URL = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET;
const horizon = new Horizon.Server(HORIZON_URL);
const rpc = new SorobanRpc.Server(RPC_URL);

const VENDOR_PUBLIC = process.env.VENDOR_PUBLIC || 'GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN';
const CLIENT_SECRET = process.env.CLIENT_SECRET || process.env.STELLAR_CLIENT_SECRET || process.env.VENDOR_SECRET;
const AGENT_REGISTRY_CONTRACT =
  process.env.AGENT_REGISTRY_CONTRACT || 'CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M';

const AGENT_NAME = process.env.AGENT_NAME || 'Bora AI Agent';

const MAX_PRICES: Record<string, number> = {
  'marketing-plan': 0.05,
  'sales-script': 0.03,
  'contract-draft': 0.10,
};

const SERVICES = ['marketing-plan', 'sales-script', 'contract-draft'];

interface ServiceResult {
  success: boolean;
  txHash?: string;
  service?: string;
  price?: number;
  paidTo?: string;
  error?: string;
}

async function registerAgentOnChain(keypair: Keypair): Promise<string | null> {
  console.log('\n  Registering agent in AgentRegistry contract...');
  try {
    const contract = new Contract(AGENT_REGISTRY_CONTRACT);
    const agentAddress = new Address(keypair.publicKey());

    const servicesScMap = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('MarketingAnalysis')]),
        val: nativeToScVal(BigInt(50_000), { type: 'i128' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('SalesScript')]),
        val: nativeToScVal(BigInt(30_000), { type: 'i128' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('ContractDraft')]),
        val: nativeToScVal(BigInt(100_000), { type: 'i128' }),
      }),
    ]);

    const registerOp = contract.call(
      'register_agent',
      nativeToScVal(agentAddress, { type: 'address' }),
      nativeToScVal(AGENT_NAME, { type: 'string' }),
      servicesScMap
    );

    const account = await rpc.getAccount(keypair.publicKey());
    const tx = new TransactionBuilder(account as any, {
      fee: '200000',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(registerOp)
      .setTimeout(60)
      .build();

    const simulated = await rpc.simulateTransaction(tx);
    if ('error' in simulated && simulated.error) {
      console.log(`  Agent registry simulation failed (may already be registered): ${simulated.error}`);
      return null;
    }

    const prepared = await rpc.prepareTransaction(tx);
    (prepared as any).sign(keypair);

    const result = await rpc.sendTransaction(prepared as any);
    if (result.status === 'ERROR') {
      console.log('  Agent registry submission error:', result.errorResult);
      return null;
    }

    for (let i = 0; i < 15; i++) {
      await sleep(2000);
      const poll = await rpc.getTransaction(result.hash);
      if (poll.status === 'SUCCESS') {
        console.log(`  Agent registered on-chain: https://stellar.expert/explorer/testnet/tx/${result.hash}`);
        return result.hash;
      }
      if (poll.status === 'FAILED') {
        console.log('  Agent registration failed on-chain.');
        return null;
      }
    }

    console.log(`  Agent registration pending: ${result.hash}`);
    return result.hash;
  } catch (error: any) {
    console.log(`  Agent registration skipped: ${error.message}`);
    return null;
  }
}

async function payAndCallService(keypair: Keypair, serviceId: string): Promise<ServiceResult> {
  console.log(`\n  Service: ${serviceId}`);

  const price = MAX_PRICES[serviceId] || 0.05;

  try {
    const account = await horizon.loadAccount(keypair.publicKey());

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(Operation.payment({
        destination: VENDOR_PUBLIC,
        asset: Asset.native(),
        amount: price.toString(),
      }))
      .addMemo(Memo.hash(hash(Buffer.from(`AI-BORA:${serviceId}`))))
      .setTimeout(30)
      .build();

    tx.sign(keypair);

    const result = await horizon.submitTransaction(tx);

    console.log(`  Paid ${price} XLM — TX: ${result.hash}`);
    console.log(`  Explorer: https://stellar.expert/explorer/testnet/tx/${result.hash}`);

    return { success: true, txHash: result.hash, service: serviceId, price, paidTo: VENDOR_PUBLIC };
  } catch (error: any) {
    const codes = error.response?.data?.extras?.result_codes;
    const msg = codes ? JSON.stringify(codes) : error.message;
    console.log(`  Failed: ${msg}`);
    return { success: false, error: msg };
  }
}

async function main() {
  console.log('\n════════════════════════════════════════════════════');
  console.log('  Bora Autonomous Agent v4.0');
  console.log('  Stellar payments + AgentRegistry on-chain');
  console.log('════════════════════════════════════════════════════\n');

  if (!CLIENT_SECRET || !CLIENT_SECRET.startsWith('S')) {
    console.log('  Set CLIENT_SECRET in .env');
    console.log('  Keys: https://laboratory.stellar.org');
    console.log('  Fund: curl "https://friendbot.stellar.org/?addr=YOUR_PUBLIC"');
    process.exit(1);
  }

  const keypair = Keypair.fromSecret(CLIENT_SECRET);
  console.log(`  Agent: ${keypair.publicKey().slice(0, 10)}...`);
  console.log(`  Vendor: ${VENDOR_PUBLIC.slice(0, 10)}...`);
  console.log(`  Registry: ${AGENT_REGISTRY_CONTRACT.slice(0, 10)}...`);

  await registerAgentOnChain(keypair);

  console.log('\n  Services:');
  SERVICES.forEach(s => console.log(`    ${s}: ${MAX_PRICES[s]} XLM`));
  console.log('');

  const results: { service: string; result: ServiceResult }[] = [];

  for (const service of SERVICES) {
    const result = await payAndCallService(keypair, service);
    results.push({ service, result });

    if (result.success) {
      await sleep(2000);
    }
  }

  console.log('\n════════════════════════════════════════════════════');

  let totalPaid = 0;
  let successCount = 0;

  results.forEach(({ service, result }) => {
    if (result.success) {
      totalPaid += result.price ?? 0;
      successCount++;
      console.log(`  ${service}: ${result.price} XLM — ${result.txHash?.slice(0, 16)}...`);
    } else {
      console.log(`  ${service}: FAILED`);
    }
  });

  console.log(`\n  ${successCount}/${SERVICES.length} services | ${totalPaid} XLM total`);
  console.log('  https://stellar.expert/explorer/testnet');
  console.log('');
}

main().catch(console.error);

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}
