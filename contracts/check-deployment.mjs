import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CONTRACT_ID_PATTERN = /^C[A-Z2-7]{55}$/;

// Core contracts are required for every deployment. Bóveda is optional and is
// only verified when it is part of the active deployment (env var is set).
const contracts = [
  {
    envNames: ['PROPOSAL_REGISTRY_CONTRACT'],
    wasmName: 'proposal_registry',
    required: true,
  },
  {
    envNames: ['PAYMENT_SPLITTER_CONTRACT'],
    wasmName: 'payment_splitter',
    required: true,
  },
  {
    envNames: ['AGENT_REGISTRY_CONTRACT'],
    wasmName: 'agent_registry',
    required: true,
  },
  {
    envNames: ['BOVEDA_CONTRACT_ID', 'BOVEDA_CONTRACT'],
    wasmName: 'boveda',
    // `stellar contract build` names this package's output `aibora_boveda.wasm`.
    wasmCandidates: ['aibora_boveda', 'boveda'],
    required: false,
  },
];

const network = (process.env.STELLAR_NETWORK || 'testnet').trim().toLowerCase();
if (network !== 'testnet' && network !== 'mainnet') {
  console.error(`Invalid STELLAR_NETWORK "${process.env.STELLAR_NETWORK}". Expected "testnet" or "mainnet".`);
  process.exit(1);
}

function configuredId(contract) {
  const found = contract.envNames
    .map((name) => ({ name, value: process.env[name]?.trim() || '' }))
    .filter(({ value }) => value.length > 0);
  if (found.length === 0) {
    return { envName: contract.envNames[0], id: '' };
  }
  const uniqueIds = new Set(found.map(({ value }) => value));
  if (uniqueIds.size > 1) {
    const detail = found.map(({ name, value }) => `${name}=${value}`).join(', ');
    return {
      envName: found[0].name,
      id: found[0].value,
      conflict: `Conflicting ${contract.wasmName} contract IDs: ${detail}`,
    };
  }
  return { envName: found[0].name, id: found[0].value };
}

let configError = false;
const selected = [];

for (const contract of contracts) {
  const { envName, id, conflict } = configuredId(contract);
  if (conflict) {
    console.error(`${conflict}. Set only one of ${contract.envNames.join(' / ')}.`);
    configError = true;
    continue;
  }
  if (!id) {
    if (contract.required) {
      console.error(`Set ${envName} to the deployed ${network} contract ID.`);
      configError = true;
    } else {
      console.log(
        `Bóveda is not configured for this deployment (${contract.envNames.join(' / ')} unset); skipping Bóveda verification.`,
      );
    }
    continue;
  }
  if (!CONTRACT_ID_PATTERN.test(id)) {
    console.error(
      `Invalid ${envName} "${id}": expected a Stellar contract ID matching C followed by 55 base32 characters (A-Z2-7).`,
    );
    configError = true;
    continue;
  }
  selected.push({ ...contract, envName, id });
}

if (configError) {
  process.exit(1);
}

function interfaceOf(...source) {
  return execFileSync('stellar', ['contract', 'info', 'interface', '--output', 'xdr-base64', ...source], {
    encoding: 'utf8',
    timeout: 30_000,
  }).trim();
}

function errorDetail(error) {
  const stderr = error?.stderr ? String(error.stderr).trim() : '';
  return stderr || error?.message || String(error);
}

let failed = false;

for (const contract of selected) {
  const candidates = contract.wasmCandidates ?? [contract.wasmName];
  const wasmPath = candidates
    .map((name) => fileURLToPath(new URL(`./target/deploy/${name}.wasm`, import.meta.url)))
    .find((candidate) => existsSync(candidate));
  if (!wasmPath) {
    const expected = candidates.map((name) => `/target/deploy/${name}.wasm`).join(' or ');
    console.error(
      `${contract.envName} (${contract.id}) local WASM not found (expected ${expected}). Build contracts first: stellar contract build --manifest-path contracts/Cargo.toml --out-dir contracts/target/deploy`,
    );
    failed = true;
    continue;
  }

  try {
    const localSpec = interfaceOf('--wasm', wasmPath);
    const deployedSpec = interfaceOf('--network', network, '--contract-id', contract.id);
    if (!localSpec || localSpec !== deployedSpec) {
      console.error(
        `${contract.envName} (${contract.id}) interface differs from ${contract.wasmName}.wasm on ${network}. Redeploy the current WASM or update the configured contract ID.`,
      );
      failed = true;
    } else {
      console.log(
        `${contract.envName} (${contract.id}) matches ${contract.wasmName}.wasm on ${network}.`,
      );
    }
  } catch (error) {
    console.error(
      `${contract.envName} (${contract.id}) could not be verified against ${contract.wasmName}.wasm on ${network}: ${errorDetail(error)}`,
    );
    failed = true;
  }
}

if (failed) {
  process.exit(1);
}
