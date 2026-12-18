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

test('decodes a SHA-256 hash from the SDK simulation return value', () => {
  const bytes = Buffer.alloc(32, 0x7f);
  const response: StellarSdk.rpc.Api.SimulateTransactionSuccessResponse = {
    id: 'fixture',
    latestLedger: 1,
    events: [],
    _parsed: true,
    minResourceFee: '0',
    transactionData: new StellarSdk.SorobanDataBuilder(),
    result: {
      auth: [],
      retval: StellarSdk.nativeToScVal({ pdf_hash: bytes, status: 'pending' }),
    },
  };

  assert.deepEqual(readProposalHash(response), { hash: bytes.toString('hex'), status: 'pending' });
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
