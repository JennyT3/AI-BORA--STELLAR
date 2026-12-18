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

const { readProposalHash, storeProposalOperation } = await import('./api/_lib/proposalContract.ts');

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

test('decodes a SHA-256 hash and legacy string status from the SDK simulation return value', () => {
  const bytes = Buffer.alloc(32, 0x7f);
  const response = simulationResponse(StellarSdk.nativeToScVal({ pdf_hash: bytes, status: 'pending' }));

  assert.deepEqual(readProposalHash(response), { hash: bytes.toString('hex'), status: 'pending' });
});

test('decodes a contracttype enum status variant from the SDK simulation return value', () => {
  const bytes = Buffer.alloc(32, 0x7f);
  const pending = simulationResponse(
    proposalScVal(bytes, StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvSymbol('Pending')])),
  );
  assert.deepEqual(readProposalHash(pending), { hash: bytes.toString('hex'), status: 'pending' });

  const accepted = simulationResponse(
    proposalScVal(bytes, StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvSymbol('Accepted')])),
  );
  assert.deepEqual(readProposalHash(accepted), { hash: bytes.toString('hex'), status: 'accepted' });
});

test('ignores malformed proposal status encodings', () => {
  const bytes = Buffer.alloc(32, 0x7f);
  for (const status of [
    StellarSdk.xdr.ScVal.scvU32(1),
    StellarSdk.xdr.ScVal.scvVec([
      StellarSdk.xdr.ScVal.scvSymbol('Pending'),
      StellarSdk.xdr.ScVal.scvSymbol('Accepted'),
    ]),
  ]) {
    assert.deepEqual(readProposalHash(simulationResponse(proposalScVal(bytes, status))), {
      hash: bytes.toString('hex'),
      status: null,
    });
  }
});

test('anchors a hash and an opaque reference with the deployed admin signature', () => {
  const contract = 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';
  const admin = StellarSdk.Keypair.random().publicKey();
  const hash = 'abcdef12'.repeat(8);
  const operation = storeProposalOperation(contract, admin, 'proposal-1', hash, 1.25);
  const body = operation.body;
  if (body.type !== 'invokeHostFunction') throw new Error('Expected a contract invocation');
  const hostFunction = body.invokeHostFunctionOp.hostFunction;
  if (hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('Expected a contract call');
  const invocation = hostFunction.invokeContract;
  const [signer, id, reference, bytes, baseUnits] = invocation.args.map(StellarSdk.scValToNative);

  assert.equal(invocation.functionName.toString(), 'store_proposal');
  assert.equal(signer, admin);
  assert.equal(id, 'proposal-1');
  assert.match(reference, /^[a-f0-9]{64}$/);
  assert.equal(Buffer.from(bytes).toString('hex'), hash);
  assert.equal(baseUnits, 12500000n);
});
