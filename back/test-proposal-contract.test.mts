import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as StellarSdk from '@stellar/stellar-sdk';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('file:') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  LEGACY_PROPOSAL_REGISTRY_ID,
  proposalClientRef,
  readProposalHash,
  readableProposalRegistries,
  resolveProposalRegistry,
  storeLegacyProposalOperation,
  storeProposalOperation,
  storeProposalOperationForRegistry,
  writableProposalRegistry,
} = await import('./api/_lib/proposalContract.ts');

function contractId(seed: number): string {
  return StellarSdk.StrKey.encodeContract(Buffer.alloc(32, seed));
}

function simulationResponse(retval: StellarSdk.xdr.ScVal): StellarSdk.rpc.Api.SimulateTransactionSuccessResponse {
  return {
    id: 'fixture',
    latestLedger: 1,
    events: [],
    _parsed: true,
    minResourceFee: '0',
    transactionData: new StellarSdk.SorobanDataBuilder(),
    result: { auth: [], retval },
  };
}

function proposalScVal(bytes: Buffer, status: StellarSdk.xdr.ScVal): StellarSdk.xdr.ScVal {
  return StellarSdk.xdr.ScVal.scvMap([
    new StellarSdk.xdr.ScMapEntry({
      key: StellarSdk.xdr.ScVal.scvSymbol('pdf_hash'),
      val: StellarSdk.nativeToScVal(bytes, { type: 'bytes' }),
    }),
    new StellarSdk.xdr.ScMapEntry({
      key: StellarSdk.xdr.ScVal.scvSymbol('status'),
      val: status,
    }),
  ]);
}

function optionWrapped(value: StellarSdk.xdr.ScVal): StellarSdk.xdr.ScVal {
  return StellarSdk.xdr.ScVal.scvVec([value]);
}

test('decodes a SHA-256 hash and legacy string status from the SDK simulation return value', async () => {
  const bytes = Buffer.alloc(32, 0x7f);
  const response = simulationResponse(StellarSdk.nativeToScVal({ pdf_hash: bytes, status: 'pending' }));

  assert.deepEqual(await readProposalHash(response), { hash: bytes.toString('hex'), status: 'pending' });
});

test('decodes Option-wrapped legacy and current Proposal responses plus tuple fallbacks', async () => {
  const bytes = Buffer.alloc(32, 0x7e);

  const legacyOption = simulationResponse(optionWrapped(
    StellarSdk.nativeToScVal({ pdf_hash: bytes, status: 'pending', client_email: proposalClientRef('p1') }),
  ));
  assert.deepEqual(await readProposalHash(legacyOption), { hash: bytes.toString('hex'), status: 'pending' });

  const currentOption = simulationResponse(optionWrapped(
    proposalScVal(bytes, StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvSymbol('Accepted')])),
  ));
  assert.deepEqual(await readProposalHash(currentOption), { hash: bytes.toString('hex'), status: 'accepted' });

  const tuple = simulationResponse(StellarSdk.xdr.ScVal.scvVec([
    StellarSdk.nativeToScVal(bytes, { type: 'bytes' }),
    StellarSdk.nativeToScVal('paid', { type: 'string' }),
  ]));
  assert.deepEqual(await readProposalHash(tuple), { hash: bytes.toString('hex'), status: 'paid' });
});

test('decodes a contracttype enum status variant from the SDK simulation return value', async () => {
  const bytes = Buffer.alloc(32, 0x7f);
  const pending = simulationResponse(
    proposalScVal(bytes, StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvSymbol('Pending')])),
  );
  assert.deepEqual(await readProposalHash(pending), { hash: bytes.toString('hex'), status: 'pending' });

  const accepted = simulationResponse(
    proposalScVal(bytes, StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvSymbol('Accepted')])),
  );
  assert.deepEqual(await readProposalHash(accepted), { hash: bytes.toString('hex'), status: 'accepted' });
});

test('ignores malformed proposal status encodings', async () => {
  const bytes = Buffer.alloc(32, 0x7f);
  for (const status of [
    StellarSdk.xdr.ScVal.scvU32(1),
    StellarSdk.xdr.ScVal.scvVec([
      StellarSdk.xdr.ScVal.scvSymbol('Pending'),
      StellarSdk.xdr.ScVal.scvSymbol('Accepted'),
    ]),
  ]) {
    assert.deepEqual(await readProposalHash(simulationResponse(proposalScVal(bytes, status))), {
      hash: bytes.toString('hex'),
      status: null,
    });
  }
});

test('anchors a hash and an opaque reference with the deployed admin signature', async () => {
  const contract = 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';
  const admin = StellarSdk.Keypair.random().publicKey();
  const hash = 'abcdef12'.repeat(8);
  const operation = await storeProposalOperation(contract, admin, 'proposal-1', hash, 1.25);
  const body = operation.body;
  if (body.type !== 'invokeHostFunction') throw new Error('Expected a contract invocation');
  const hostFunction = body.invokeHostFunctionOp.hostFunction;
  if (hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('Expected a contract call');
  const invocation = hostFunction.invokeContract;
  const [signer, id, reference, bytes, baseUnits] = invocation.args.map(StellarSdk.scValToNative);

  assert.equal(invocation.functionName.toString(), 'store_proposal');
  assert.equal(signer, admin);
  assert.equal(id, 'proposal-1');
  assert.equal(reference, proposalClientRef('proposal-1'));
  assert.match(reference, /^[a-f0-9]{64}$/);
  assert.equal(Buffer.from(bytes).toString('hex'), hash);
  assert.equal(baseUnits, 12500000n);
});

test('builds the legacy 4-arg store_proposal call with a hashed client reference and no email/admin', async () => {
  const admin = StellarSdk.Keypair.random().publicKey();
  const hash = 'abcdef12'.repeat(8);
  const operation = await storeLegacyProposalOperation(LEGACY_PROPOSAL_REGISTRY_ID, 'proposal-legacy', hash, 1.25);
  const body = operation.body;
  if (body.type !== 'invokeHostFunction') throw new Error('Expected a contract invocation');
  const hostFunction = body.invokeHostFunctionOp.hostFunction;
  if (hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('Expected a contract call');
  const invocation = hostFunction.invokeContract;
  const args = invocation.args.map(StellarSdk.scValToNative);

  assert.equal(invocation.functionName.toString(), 'store_proposal');
  assert.equal(args.length, 4);
  assert.equal(args[0], 'proposal-legacy');
  assert.equal(args[1], proposalClientRef('proposal-legacy'));
  assert.match(args[1], /^[a-f0-9]{64}$/);
  assert.ok(!args.includes(admin));
  assert.ok(!args.join(' ').includes('@'));
  assert.equal(Buffer.from(args[2]).toString('hex'), hash);
  assert.equal(Buffer.from(args[2]).length, 32);
  assert.equal(args[3], 12500000n);
});

test('resolves the testnet legacy fallback while preserving configured current registries', async () => {
  const current = contractId(41);
  const unset = resolveProposalRegistry({ STELLAR_NETWORK: 'testnet' });
  assert.deepEqual(unset, {
    contractId: LEGACY_PROPOSAL_REGISTRY_ID,
    kind: 'legacy',
    network: 'testnet',
    fallback: true,
    configured: false,
  });
  assert.equal(writableProposalRegistry({ STELLAR_NETWORK: 'testnet' }), LEGACY_PROPOSAL_REGISTRY_ID);
  assert.deepEqual(readableProposalRegistries({ STELLAR_NETWORK: 'testnet' }), [LEGACY_PROPOSAL_REGISTRY_ID]);

  const configuredLegacy = resolveProposalRegistry({
    STELLAR_NETWORK: 'testnet',
    PROPOSAL_REGISTRY_CONTRACT: LEGACY_PROPOSAL_REGISTRY_ID,
  });
  assert.deepEqual(configuredLegacy, {
    contractId: LEGACY_PROPOSAL_REGISTRY_ID,
    kind: 'legacy',
    network: 'testnet',
    fallback: true,
    configured: true,
  });

  const configuredCurrent = resolveProposalRegistry({
    STELLAR_NETWORK: 'testnet',
    PROPOSAL_REGISTRY_CONTRACT: current,
  });
  assert.deepEqual(configuredCurrent, {
    contractId: current,
    kind: 'current',
    network: 'testnet',
    fallback: false,
    configured: true,
  });
  assert.equal(writableProposalRegistry({
    STELLAR_NETWORK: 'testnet',
    PROPOSAL_REGISTRY_CONTRACT: current,
  }), current);
  assert.deepEqual(readableProposalRegistries({
    STELLAR_NETWORK: 'testnet',
    PROPOSAL_REGISTRY_CONTRACT: current,
  }), [current, LEGACY_PROPOSAL_REGISTRY_ID]);

  const admin = StellarSdk.Keypair.random().publicKey();
  const hash = 'ab'.repeat(32);
  const legacyOp = await storeProposalOperationForRegistry(unset!, admin, 'p-legacy', hash, 1);
  const legacyFn = legacyOp.body.invokeHostFunctionOp.hostFunction.invokeContract;
  assert.equal(legacyFn.args.length, 4);
  const currentOp = await storeProposalOperationForRegistry(configuredCurrent!, admin, 'p-current', hash, 1);
  const currentFn = currentOp.body.invokeHostFunctionOp.hostFunction.invokeContract;
  assert.equal(currentFn.args.length, 5);
  assert.equal(StellarSdk.scValToNative(currentFn.args[0]), admin);
});

test('never falls back to the legacy testnet registry on mainnet', () => {
  const current = contractId(42);
  assert.equal(resolveProposalRegistry({ STELLAR_NETWORK: 'mainnet' }), null);
  assert.equal(writableProposalRegistry({ STELLAR_NETWORK: 'mainnet' }), undefined);
  assert.deepEqual(readableProposalRegistries({ STELLAR_NETWORK: 'mainnet' }), []);

  assert.equal(resolveProposalRegistry({
    STELLAR_NETWORK: 'mainnet',
    PROPOSAL_REGISTRY_CONTRACT: LEGACY_PROPOSAL_REGISTRY_ID,
  }), null);
  assert.deepEqual(readableProposalRegistries({
    STELLAR_NETWORK: 'mainnet',
    PROPOSAL_REGISTRY_CONTRACT: LEGACY_PROPOSAL_REGISTRY_ID,
  }), []);

  const mainnetCurrent = resolveProposalRegistry({
    STELLAR_NETWORK: 'mainnet',
    PROPOSAL_REGISTRY_CONTRACT: current,
  });
  assert.deepEqual(mainnetCurrent, {
    contractId: current,
    kind: 'current',
    network: 'mainnet',
    fallback: false,
    configured: true,
  });
  assert.deepEqual(readableProposalRegistries({
    STELLAR_NETWORK: 'mainnet',
    PROPOSAL_REGISTRY_CONTRACT: current,
  }), [current]);
});
