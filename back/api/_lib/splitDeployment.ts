import type * as StellarSdk from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE, SOROBAN_RPC_URL as RPC_URL } from './stellarNetwork.js';

const SPLIT_FUNCTION = 'record_received_and_split';
const SPLIT_INPUTS = [
  ['admin', 'scSpecTypeAddress'],
  ['id', 'scSpecTypeString'],
  ['total_amount', 'scSpecTypeI128'],
  ['token_contract', 'scSpecTypeAddress'],
  ['admin_address', 'scSpecTypeAddress'],
  ['collaborator_address', 'scSpecTypeAddress'],
  ['payer_address', 'scSpecTypeAddress'],
];

type SplitDeployment = { vendor: string; contractId: string; tokenContractId: string; issuer: string };
type CachedCheck = { key: string; expiresAt: number; result: Promise<boolean> };
let cached: CachedCheck | undefined;

export function supportsAtomicSplit(spec: StellarSdk.contract.Spec): boolean {
  const fn = spec.funcs().find(({ name }) => name.toString() === SPLIT_FUNCTION);
  if (!fn || fn.inputs.length !== SPLIT_INPUTS.length || fn.outputs.length !== 1) return false;
  const result = fn.outputs[0];
  return fn.inputs.every(({ name, type }, index) =>
    name.toString() === SPLIT_INPUTS[index][0] && type.type === SPLIT_INPUTS[index][1]) &&
    result.type === 'scSpecTypeTuple' && result.tuple.valueTypes.length === 2 &&
    result.tuple.valueTypes.every(({ type }) => type === 'scSpecTypeI128');
}

async function readDeployment({ vendor, contractId, tokenContractId }: SplitDeployment) {
  const sdk = await import('@stellar/stellar-sdk');
  const server = new sdk.rpc.Server(RPC_URL, { timeout: 4_000 });
  const [splitter, token] = await Promise.all([
    server.getContractInstance(contractId),
    server.getContractInstance(tokenContractId),
  ]);
  if (splitter.executable.type !== 'contractExecutableWasm' ||
      token.executable.type !== 'contractExecutableStellarAsset') return false;

  // The Rust contract's instance key is DataKey::Admin, encoded as [Symbol("Admin")].
  const admin = splitter.storage?.find(({ key }) => key.type === 'scvVec' &&
    key.vec?.length === 1 && key.vec[0].type === 'scvSymbol' && key.vec[0].sym.toString() === 'Admin');
  if (!admin || sdk.scValToNative(admin.val) !== vendor) return false;

  const wasm = await server.getContractWasmByHash(splitter.executable.wasmHash.value);
  return supportsAtomicSplit(sdk.contract.Spec.fromWasm(wasm));
}

export async function verifySplitDeployment(deployment: SplitDeployment): Promise<boolean> {
  const sdk = await import('@stellar/stellar-sdk');
  if (!sdk.StrKey.isValidEd25519PublicKey(deployment.issuer) ||
      !sdk.StrKey.isValidContract(deployment.contractId) ||
      !sdk.StrKey.isValidContract(deployment.tokenContractId)) {
    return false;
  }
  const expectedToken = new sdk.Asset('USDC', deployment.issuer).contractId(NETWORK_PASSPHRASE);
  if (expectedToken !== deployment.tokenContractId) return false;

  // One entry per warm process, tied to the exact configured network identities.
  // Share the in-flight request and keep failures briefly to avoid hammering RPC.
  const key = JSON.stringify(deployment);
  if (cached?.key === key && cached.expiresAt > Date.now()) return cached.result;

  const entry: CachedCheck = {
    key,
    expiresAt: Date.now() + 10_000,
    result: readDeployment(deployment)
      .catch(() => false)
      .then(compatible => {
        entry.expiresAt = Date.now() + (compatible ? 45_000 : 5_000);
        return compatible;
      }),
  };
  cached = entry;
  return entry.result;
}
