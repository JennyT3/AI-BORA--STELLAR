import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const contracts = {
  PROPOSAL_REGISTRY_CONTRACT: 'proposal_registry',
  PAYMENT_SPLITTER_CONTRACT: 'payment_splitter',
  AGENT_REGISTRY_CONTRACT: 'agent_registry',
};

function interfaceOf(...source) {
  return execFileSync('stellar', ['contract', 'info', 'interface', '--output', 'xdr-base64', ...source], {
    encoding: 'utf8',
    timeout: 30_000,
  }).trim();
}

for (const [envName, fileName] of Object.entries(contracts)) {
  const id = process.env[envName]?.trim();
  if (!id) {
    console.error(`Set ${envName} to the deployed testnet contract ID.`);
    process.exitCode = 1;
    continue;
  }

  try {
    const path = fileURLToPath(new URL(`./target/deploy/${fileName}.wasm`, import.meta.url));
    const localSpec = interfaceOf('--wasm', path);
    const testnetSpec = interfaceOf('--network', 'testnet', '--contract-id', id);
    if (!localSpec || localSpec !== testnetSpec) {
      console.error(`${envName} interface differs from ${fileName}.wasm.`);
      process.exitCode = 1;
    } else {
      console.log(`${envName} matches ${fileName}.wasm.`);
    }
  } catch (error) {
    console.error(`${envName} could not be verified.`, error.message);
    process.exitCode = 1;
  }
}
