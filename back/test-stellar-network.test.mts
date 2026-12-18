import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, Networks, StrKey } from '@stellar/stellar-sdk';

process.env.STELLAR_NETWORK = 'testnet';
for (const key of [
  'STELLAR_HORIZON_URL',
  'STELLAR_SOROBAN_RPC_URL',
  'STELLAR_NETWORK_PASSPHRASE',
  'STELLAR_EXPLORER_BASE',
  'USDC_ISSUER',
  'USDC_CONTRACT_ID',
  'PROPOSAL_REGISTRY_CONTRACT',
  'PAYMENT_SPLITTER_CONTRACT',
  'AGENT_REGISTRY_CONTRACT',
]) {
  delete process.env[key];
}

const {
  STELLAR_NETWORK_DEFAULTS,
  resolveStellarConfig,
  resolveStellarNetwork,
  validateStellarNetworkConfig,
} = await import('./api/_lib/stellarNetwork.ts');

function contractId(seed: number): string {
  return StrKey.encodeContract(Buffer.alloc(32, seed));
}

function mainnetEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const vendor = Keypair.random();
  const admin = Keypair.random();
  return {
    STELLAR_NETWORK: 'mainnet',
    VENDOR_PUBLIC: vendor.publicKey(),
    VENDOR_SECRET: vendor.secret(),
    STELLAR_ADMIN_PUBLIC: admin.publicKey(),
    STELLAR_ADMIN_SECRET: admin.secret(),
    PROPOSAL_REGISTRY_CONTRACT: contractId(11),
    PAYMENT_SPLITTER_CONTRACT: contractId(12),
    USDC_CONTRACT_ID: contractId(13),
    AGENT_REGISTRY_CONTRACT: contractId(14),
    ...overrides,
  };
}

test('network selection defaults to testnet and rejects unsupported values', () => {
  assert.equal(resolveStellarNetwork(undefined), 'testnet');
  assert.equal(resolveStellarNetwork(''), 'testnet');
  assert.equal(resolveStellarNetwork(' TESTNET '), 'testnet');
  assert.equal(resolveStellarNetwork('mainnet'), 'mainnet');
  assert.throws(() => resolveStellarNetwork('futurenet'), /Invalid STELLAR_NETWORK/);
});

test('resolveStellarConfig derives all defaults from STELLAR_NETWORK', () => {
  const testnet = resolveStellarConfig({});
  assert.equal(testnet.network, 'testnet');
  assert.equal(testnet.horizonUrl, STELLAR_NETWORK_DEFAULTS.testnet.horizonUrl);
  assert.equal(testnet.sorobanRpcUrl, STELLAR_NETWORK_DEFAULTS.testnet.sorobanRpcUrl);
  assert.equal(testnet.networkPassphrase, Networks.TESTNET);
  assert.equal(testnet.explorerBase, STELLAR_NETWORK_DEFAULTS.testnet.explorerBase);
  assert.equal(testnet.usdcIssuer, STELLAR_NETWORK_DEFAULTS.testnet.usdcIssuer);

  const mainnet = resolveStellarConfig(mainnetEnv(), { requireMainnetReady: false });
  assert.equal(mainnet.network, 'mainnet');
  assert.equal(mainnet.horizonUrl, STELLAR_NETWORK_DEFAULTS.mainnet.horizonUrl);
  assert.equal(mainnet.sorobanRpcUrl, STELLAR_NETWORK_DEFAULTS.mainnet.sorobanRpcUrl);
  assert.equal(mainnet.networkPassphrase, Networks.PUBLIC);
  assert.equal(mainnet.explorerBase, STELLAR_NETWORK_DEFAULTS.mainnet.explorerBase);
  assert.equal(mainnet.usdcIssuer, STELLAR_NETWORK_DEFAULTS.mainnet.usdcIssuer);
});

test('explicit network overrides are applied when consistent', () => {
  const config = resolveStellarConfig({
    STELLAR_NETWORK: 'testnet',
    STELLAR_HORIZON_URL: 'https://horizon-proxy.example.test/',
    STELLAR_SOROBAN_RPC_URL: 'https://rpc-proxy.example.test',
    STELLAR_NETWORK_PASSPHRASE: Networks.TESTNET,
    STELLAR_EXPLORER_BASE: 'https://explorer.example.test/testnet/',
    USDC_ISSUER: Keypair.random().publicKey(),
    PROPOSAL_REGISTRY_CONTRACT: contractId(21),
  });
  assert.equal(config.horizonUrl, 'https://horizon-proxy.example.test');
  assert.equal(config.sorobanRpcUrl, 'https://rpc-proxy.example.test');
  assert.equal(config.explorerBase, 'https://explorer.example.test/testnet');
  assert.equal(config.proposalRegistryContract, contractId(21));
});

test('cross-network passphrase and URL overrides are rejected before network calls', () => {
  assert.throws(() => resolveStellarConfig({
    STELLAR_NETWORK: 'testnet',
    STELLAR_NETWORK_PASSPHRASE: Networks.PUBLIC,
  }), /mainnet passphrase/);
  assert.throws(() => resolveStellarConfig({
    STELLAR_NETWORK: 'mainnet',
    STELLAR_NETWORK_PASSPHRASE: Networks.TESTNET,
  }), /testnet passphrase/);

  for (const [key, value] of [
    ['STELLAR_HORIZON_URL', 'https://horizon.stellar.org'],
    ['STELLAR_SOROBAN_RPC_URL', 'https://soroban.stellar.org'],
    ['STELLAR_EXPLORER_BASE', 'https://stellar.expert/explorer/public'],
  ] as const) {
    assert.throws(() => resolveStellarConfig({ STELLAR_NETWORK: 'testnet', [key]: value }), /mainnet endpoint/);
  }
  for (const [key, value] of [
    ['STELLAR_HORIZON_URL', 'https://horizon-testnet.stellar.org'],
    ['STELLAR_SOROBAN_RPC_URL', 'https://soroban-testnet.stellar.org'],
    ['STELLAR_EXPLORER_BASE', 'https://stellar.expert/explorer/testnet'],
  ] as const) {
    assert.throws(() => resolveStellarConfig({
      STELLAR_NETWORK: 'mainnet',
      [key]: value,
    }), /testnet endpoint/);
  }
});

test('invalid URLs, issuers and contract IDs produce clear errors', () => {
  assert.throws(() => resolveStellarConfig({ STELLAR_HORIZON_URL: 'ftp://example.test' }), /http or https/);
  assert.throws(() => resolveStellarConfig({ STELLAR_SOROBAN_RPC_URL: 'not-a-url' }), /valid http\(s\) URL/);
  assert.throws(() => resolveStellarConfig({ USDC_ISSUER: 'not-an-issuer' }), /USDC_ISSUER/);
  assert.throws(() => resolveStellarConfig({ USDC_CONTRACT_ID: 'not-a-contract' }), /USDC_CONTRACT_ID/);
  assert.throws(() => resolveStellarConfig({ PAYMENT_SPLITTER_CONTRACT: Keypair.random().publicKey() }), /PAYMENT_SPLITTER_CONTRACT/);
});

test('mainnet strict validation requires contracts and matching keypairs', () => {
  assert.throws(() => validateStellarNetworkConfig({ STELLAR_NETWORK: 'mainnet' }), /mainnet requires/);
  assert.equal(validateStellarNetworkConfig(mainnetEnv()).network, 'mainnet');

  const vendor = Keypair.random();
  assert.throws(() => validateStellarNetworkConfig(mainnetEnv({
    VENDOR_SECRET: vendor.secret(),
    VENDOR_PUBLIC: Keypair.random().publicKey(),
  })), /does not match VENDOR_PUBLIC/);

  assert.throws(() => validateStellarNetworkConfig(mainnetEnv({
    VENDOR_SECRET: 'not-a-secret',
  })), /VENDOR_SECRET/);
});
