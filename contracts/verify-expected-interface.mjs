#!/usr/bin/env node
// Verify a Soroban contract interface against contracts/expected-interfaces.json.
//
// Local Wasm files are decoded directly (contractspecv0 custom section), so this
// check works even when the installed stellar CLI predates soroban-sdk v30.
// Deployed contracts are fetched with:
//   stellar contract info interface --network <net> --contract-id <id> --output xdr-base64
//
// Usage:
//   node contracts/verify-expected-interface.mjs --all \
//     [--wasm-dir contracts/target/wasm32v1-none/release]
//   node contracts/verify-expected-interface.mjs --contract proposal_registry --wasm path/to.wasm
//   node contracts/verify-expected-interface.mjs --contract payment_splitter \
//     --network testnet --contract-id C...

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACTS_DIR = dirname(fileURLToPath(import.meta.url));
const EXPECTED_PATH = resolve(CONTRACTS_DIR, 'expected-interfaces.json');
const expected = JSON.parse(readFileSync(EXPECTED_PATH, 'utf8'));
const contracts = expected.contracts ?? {};

const EVENT_DATA_FORMATS = ['single-value', 'vec', 'map'];
const EVENT_PARAM_LOCATIONS = ['data', 'topic'];

class InterfaceError extends Error {}

class XdrReader {
  constructor(buffer, label) {
    this.buffer = buffer;
    this.offset = 0;
    this.label = label;
  }

  remaining() {
    return this.buffer.length - this.offset;
  }

  u32() {
    if (this.remaining() < 4) {
      throw new InterfaceError(`${this.label}: truncated XDR at offset ${this.offset}`);
    }
    const value = this.buffer.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  string() {
    const length = this.u32();
    if (length > this.remaining()) {
      throw new InterfaceError(`${this.label}: invalid XDR string length ${length} at offset ${this.offset - 4}`);
    }
    const start = this.offset;
    this.offset += length;
    const paddedEnd = start + Math.ceil(length / 4) * 4;
    if (paddedEnd > this.buffer.length) {
      throw new InterfaceError(`${this.label}: truncated XDR string padding at offset ${start}`);
    }
    const value = this.buffer.subarray(start, start + length).toString('utf8');
    this.offset = paddedEnd;
    return value;
  }

  typeDef() {
    const start = this.offset;
    const kind = this.u32();
    switch (kind) {
      case 0: return 'Val';
      case 1: return 'Bool';
      case 2: return 'Void';
      case 3: return 'Error';
      case 4: return 'U32';
      case 5: return 'I32';
      case 6: return 'U64';
      case 7: return 'I64';
      case 8: return 'Timepoint';
      case 9: return 'Duration';
      case 10: return 'U128';
      case 11: return 'I128';
      case 12: return 'U256';
      case 13: return 'I256';
      case 14: return 'Bytes';
      case 16: return 'String';
      case 17: return 'Symbol';
      case 19: return 'Address';
      case 20: return 'MuxedAddress';
      case 1000:
        return `Option<${this.typeDef()}>`;
      case 1001: {
        const ok = this.typeDef();
        const error = this.typeDef();
        return `Result<${ok}, ${error}>`;
      }
      case 1002:
        return `Vec<${this.typeDef()}>`;
      case 1004: {
        const key = this.typeDef();
        const value = this.typeDef();
        return `Map<${key}, ${value}>`;
      }
      case 1005: {
        const count = this.u32();
        const types = [];
        for (let i = 0; i < count; i += 1) types.push(this.typeDef());
        return `Tuple<${types.join(', ')}>`;
      }
      case 1006:
        return `BytesN<${this.u32()}>`;
      case 2000:
        return shortTypeName(this.string());
      default:
        throw new InterfaceError(`${this.label}: unknown ScSpecTypeDef discriminant ${kind} at offset ${start}`);
    }
  }

  typeDefList() {
    const count = this.u32();
    const values = [];
    for (let i = 0; i < count; i += 1) values.push(this.typeDef());
    return values;
  }

  specEntry() {
    const start = this.offset;
    const kind = this.u32();
    switch (kind) {
      case 0: { // ScSpecEntryFunctionV0
        this.string(); // doc
        const name = this.string();
        const inputCount = this.u32();
        const inputs = [];
        for (let i = 0; i < inputCount; i += 1) {
          this.string(); // doc
          const inputName = this.string();
          inputs.push([inputName, this.typeDef()]);
        }
        const outputs = this.typeDefList();
        return { kind: 'function', name, inputs, outputs };
      }
      case 1: { // ScSpecEntryUdtStructV0
        this.string(); // doc
        this.string(); // lib
        const name = shortTypeName(this.string());
        const fieldCount = this.u32();
        const fields = {};
        for (let i = 0; i < fieldCount; i += 1) {
          this.string(); // doc
          const fieldName = this.string();
          fields[fieldName] = this.typeDef();
        }
        return { kind: 'struct', name, fields };
      }
      case 2: { // ScSpecEntryUdtUnionV0
        this.string(); // doc
        this.string(); // lib
        const name = shortTypeName(this.string());
        const caseCount = this.u32();
        const cases = [];
        for (let i = 0; i < caseCount; i += 1) {
          const caseKind = this.u32();
          if (caseKind === 0) {
            this.string(); // doc
            cases.push(this.string());
          } else if (caseKind === 1) {
            this.string(); // doc
            const caseName = this.string();
            const types = this.typeDefList();
            cases.push(`${caseName}(${types.join(', ')})`);
          } else {
            throw new InterfaceError(`${this.label}: unknown union case kind ${caseKind} at offset ${this.offset - 4}`);
          }
        }
        return { kind: 'union', name, cases };
      }
      case 3: // ScSpecEntryUdtEnumV0
      case 4: { // ScSpecEntryUdtErrorEnumV0
        this.string(); // doc
        this.string(); // lib
        const name = shortTypeName(this.string());
        const caseCount = this.u32();
        const cases = [];
        for (let i = 0; i < caseCount; i += 1) {
          this.string(); // doc
          const caseName = this.string();
          const value = this.u32();
          cases.push({ name: caseName, value });
        }
        return { kind: kind === 3 ? 'enum' : 'errorEnum', name, cases };
      }
      case 5: { // ScSpecEntryEventV0
        this.string(); // doc
        this.string(); // lib
        const name = shortTypeName(this.string());
        const topicCount = this.u32();
        const topics = [];
        for (let i = 0; i < topicCount; i += 1) topics.push(this.string());
        const paramCount = this.u32();
        const params = [];
        for (let i = 0; i < paramCount; i += 1) {
          this.string(); // doc
          const paramName = this.string();
          const paramType = this.typeDef();
          const location = this.u32();
          if (!(location in EVENT_PARAM_LOCATIONS)) {
            throw new InterfaceError(`${this.label}: unknown event param location ${location}`);
          }
          params.push([paramName, paramType, EVENT_PARAM_LOCATIONS[location]]);
        }
        const dataFormat = this.u32();
        if (!(dataFormat in EVENT_DATA_FORMATS)) {
          throw new InterfaceError(`${this.label}: unknown event data format ${dataFormat}`);
        }
        return { kind: 'event', name, topics, params, dataFormat: EVENT_DATA_FORMATS[dataFormat] };
      }
      default:
        throw new InterfaceError(`${this.label}: unknown ScSpecEntry kind ${kind} at offset ${start}`);
    }
  }
}

function shortTypeName(name) {
  const parts = name.split('::').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : name;
}

function parseInterfaceEntries(buffer, label) {
  const reader = new XdrReader(buffer, label);
  const parsed = {
    functions: new Map(),
    types: new Map(),
    events: new Map(),
  };

  while (reader.remaining() > 0) {
    const entry = reader.specEntry();
    if (entry.kind === 'function') {
      if (parsed.functions.has(entry.name)) {
        throw new InterfaceError(`${label}: duplicate function spec ${entry.name}`);
      }
      parsed.functions.set(entry.name, { inputs: entry.inputs, outputs: entry.outputs });
    } else if (entry.kind === 'event') {
      if (parsed.events.has(entry.name)) {
        throw new InterfaceError(`${label}: duplicate event spec ${entry.name}`);
      }
      parsed.events.set(entry.name, {
        topics: entry.topics,
        params: entry.params,
        dataFormat: entry.dataFormat,
      });
    } else {
      parsed.types.set(entry.name, entry);
    }
  }
  return parsed;
}

function readUleb128(buffer, cursor) {
  let value = 0;
  let shift = 0;
  for (;;) {
    if (cursor.offset >= buffer.length) throw new InterfaceError('truncated Wasm LEB128');
    const byte = buffer[cursor.offset];
    cursor.offset += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return value >>> 0;
    shift += 7;
    if (shift > 35) throw new InterfaceError('invalid Wasm LEB128');
  }
}

function extractContractSpec(wasm, label) {
  if (wasm.length < 8 ||
      wasm[0] !== 0x00 || wasm[1] !== 0x61 || wasm[2] !== 0x73 || wasm[3] !== 0x6d ||
      wasm.readUInt32LE(4) !== 1) {
    throw new InterfaceError(`${label}: not a supported Wasm binary`);
  }
  const cursor = { offset: 8 };
  const specSections = [];
  while (cursor.offset < wasm.length) {
    const sectionId = wasm[cursor.offset];
    cursor.offset += 1;
    const sectionSize = readUleb128(wasm, cursor);
    const sectionStart = cursor.offset;
    const sectionEnd = sectionStart + sectionSize;
    if (sectionEnd > wasm.length) {
      throw new InterfaceError(`${label}: truncated Wasm section ${sectionId}`);
    }
    if (sectionId === 0) {
      const nameLength = readUleb128(wasm, cursor);
      const nameEnd = cursor.offset + nameLength;
      if (nameEnd > sectionEnd) {
        throw new InterfaceError(`${label}: invalid custom section name`);
      }
      const sectionName = wasm.subarray(cursor.offset, nameEnd).toString('utf8');
      if (sectionName === 'contractspecv0') {
        specSections.push(wasm.subarray(nameEnd, sectionEnd));
      }
    }
    cursor.offset = sectionEnd;
  }
  if (specSections.length === 0) {
    throw new InterfaceError(`${label}: missing contractspecv0 custom section`);
  }
  return Buffer.concat(specSections);
}

function parseWasmInterface(path) {
  let wasm;
  try {
    wasm = readFileSync(path);
  } catch (error) {
    throw new InterfaceError(`cannot read Wasm ${path}: ${error.message}`);
  }
  return parseInterfaceEntries(extractContractSpec(wasm, path), path);
}

function parseBase64Interface(base64, label) {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned) throw new InterfaceError(`${label}: empty interface base64`);
  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer.length) throw new InterfaceError(`${label}: invalid interface base64`);
  return parseInterfaceEntries(buffer, label);
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function describe(value) {
  return JSON.stringify(value);
}

function compareTypes(actualType, expectedType, name, errors) {
  if (actualType.kind !== expectedType.kind) {
    errors.push(`type ${name}: expected kind ${expectedType.kind}, found ${actualType.kind}`);
    return;
  }
  if (expectedType.kind === 'struct') {
    const expectedFields = expectedType.fields ?? {};
    const actualFields = actualType.fields ?? {};
    const expectedNames = Object.keys(expectedFields).sort();
    const actualNames = Object.keys(actualFields).sort();
    for (const field of expectedNames) {
      if (!(field in actualFields)) {
        errors.push(`type ${name}: missing field ${field}`);
      } else if (actualFields[field] !== expectedFields[field]) {
        errors.push(`type ${name}.${field}: expected ${expectedFields[field]}, found ${actualFields[field]}`);
      }
    }
    for (const field of actualNames) {
      if (!(field in expectedFields)) errors.push(`type ${name}: unexpected field ${field}`);
    }
  } else if ('cases' in expectedType) {
    if (!sameJson(actualType.cases, expectedType.cases)) {
      errors.push(`type ${name}: expected cases ${describe(expectedType.cases)}, found ${describe(actualType.cases)}`);
    }
  }
}

function compareEvents(actual, expectedEvents, errors) {
  for (const [name, expectedEvent] of Object.entries(expectedEvents ?? {})) {
    const actualEvent = actual.events.get(name);
    if (!actualEvent) {
      errors.push(`missing event ${name}`);
      continue;
    }
    for (const key of ['topics', 'params', 'dataFormat']) {
      if (!sameJson(actualEvent[key], expectedEvent[key])) {
        errors.push(`event ${name}.${key}: expected ${describe(expectedEvent[key])}, found ${describe(actualEvent[key])}`);
      }
    }
  }
  for (const name of actual.events.keys()) {
    if (!(name in (expectedEvents ?? {}))) {
      errors.push(`unexpected event ${name} (update contracts/expected-interfaces.json if intentional)`);
    }
  }
}

function compareContract(name, actual) {
  const contract = contracts[name];
  const errors = [];

  const expectedFunctions = contract.functions ?? {};
  for (const [fnName, expectedFn] of Object.entries(expectedFunctions)) {
    const actualFn = actual.functions.get(fnName);
    if (!actualFn) {
      errors.push(`missing function ${fnName}`);
      continue;
    }
    for (const key of ['inputs', 'outputs']) {
      if (!sameJson(actualFn[key], expectedFn[key])) {
        errors.push(`function ${fnName}.${key}: expected ${describe(expectedFn[key])}, found ${describe(actualFn[key])}`);
      }
    }
  }
  for (const fnName of actual.functions.keys()) {
    if (!(fnName in expectedFunctions)) {
      errors.push(`unexpected function ${fnName} (update contracts/expected-interfaces.json if intentional)`);
    }
  }

  for (const [typeName, expectedType] of Object.entries(contract.types ?? {})) {
    const actualType = actual.types.get(typeName);
    if (!actualType) {
      errors.push(`missing type ${typeName}`);
      continue;
    }
    compareTypes(actualType, expectedType, typeName, errors);
  }

  compareEvents(actual, contract.events, errors);
  return errors;
}

function resolveTargets(options) {
  const selectedNames = options.contracts.length
    ? options.contracts
    : Object.keys(contracts);
  for (const name of selectedNames) {
    if (!(name in contracts)) {
      throw new InterfaceError(`unknown contract "${name}". Known contracts: ${Object.keys(contracts).join(', ')}`);
    }
  }

  if (options.all) {
    return selectedNames.map(name => {
      const wasmPath = options.wasmDir
        ? resolve(options.wasmDir, `${name}.wasm`)
        : resolve(CONTRACTS_DIR, contracts[name].wasm ?? `target/deploy/${name}.wasm`);
      return { name, source: 'wasm', path: wasmPath };
    });
  }

  if (options.wasm) {
    let name = options.contracts[0];
    if (!name) {
      const inferred = basename(options.wasm).replace(/\.wasm$/i, '');
      if (inferred in contracts) {
        name = inferred;
      } else {
        throw new InterfaceError(`--contract is required when the Wasm filename is not a known contract name (${inferred})`);
      }
    }
    if (options.contracts.length > 1) {
      throw new InterfaceError('--wasm can only verify one --contract at a time');
    }
    return [{ name, source: 'wasm', path: resolve(options.wasm) }];
  }

  if (options.network || options.contractId) {
    if (!options.network || !options.contractId) {
      throw new InterfaceError('--network and --contract-id must be provided together');
    }
    if (options.contracts.length !== 1) {
      throw new InterfaceError('deployed verification requires exactly one --contract');
    }
    return [{
      name: options.contracts[0],
      source: 'deployed',
      network: options.network,
      contractId: options.contractId,
      rpcUrl: options.rpcUrl,
    }];
  }

  throw new InterfaceError('no target selected; use --all, --wasm <path>, or --network <net> --contract-id <id>');
}

function readDeployedInterface(target) {
  const args = [
    'contract', 'info', 'interface',
    '--network', target.network,
    '--contract-id', target.contractId,
    '--output', 'xdr-base64',
  ];
  if (target.rpcUrl) args.push('--rpc-url', target.rpcUrl);
  let output;
  try {
    output = execFileSync('stellar', args, {
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const stderr = typeof error.stderr === 'string' ? error.stderr.trim() : '';
    const detail = stderr || error.message;
    throw new InterfaceError(
      `stellar contract info interface failed for ${target.contractId}: ${detail}\n` +
      'A Stellar CLI compatible with the deployed contract wasm is required (soroban-sdk v30 needs stellar-cli v30+).',
    );
  }
  return parseBase64Interface(output, `${target.network}:${target.contractId}`);
}

function printUsage() {
  console.log(`Usage:
  node contracts/verify-expected-interface.mjs --all [--wasm-dir <dir>] [--contract <name>...]
  node contracts/verify-expected-interface.mjs --contract <name> --wasm <path>
  node contracts/verify-expected-interface.mjs --contract <name> --network <testnet|mainnet> \\
    --contract-id <C...> [--rpc-url <url>]

Options:
  --all               Verify every contract in expected-interfaces.json from local Wasm.
  --wasm-dir <dir>    With --all, read <dir>/<contract>.wasm (default: contract spec wasm path).
  --contract <name>   Contract key in expected-interfaces.json (repeatable with --all).
  --wasm <path>       Verify one local Wasm file.
  --network <name>    Verify a deployed contract via stellar CLI (with --contract-id).
  --contract-id <id>  Deployed contract ID.
  --rpc-url <url>     Optional RPC URL passed to stellar CLI.
  -h, --help          Show this help.`);
}

function parseArgs(argv) {
  const options = {
    all: false,
    contracts: [],
    wasm: null,
    wasmDir: null,
    network: null,
    contractId: null,
    rpcUrl: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new InterfaceError(`missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case '--all': options.all = true; break;
      case '--contract': options.contracts.push(next()); break;
      case '--wasm': options.wasm = next(); break;
      case '--wasm-dir': options.wasmDir = next(); break;
      case '--network': options.network = next(); break;
      case '--contract-id': options.contractId = next(); break;
      case '--rpc-url': options.rpcUrl = next(); break;
      case '-h':
      case '--help': options.help = true; break;
      default: throw new InterfaceError(`unknown argument ${arg}`);
    }
  }
  return options;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
    if (options.help) {
      printUsage();
      return;
    }
    if (options.wasm && options.all) throw new InterfaceError('--all and --wasm cannot be combined');
    if ((options.wasm || options.all) && (options.network || options.contractId)) {
      throw new InterfaceError('choose either local Wasm verification or deployed verification');
    }
    const targets = resolveTargets(options);
    let failed = false;
    for (const target of targets) {
      const label = target.source === 'wasm' ? target.path : `${target.network}:${target.contractId}`;
      try {
        const actual = target.source === 'wasm'
          ? parseWasmInterface(target.path)
          : readDeployedInterface(target);
        const errors = compareContract(target.name, actual);
        if (errors.length) {
          failed = true;
          console.error(`FAIL ${target.name} (${label})`);
          for (const error of errors) console.error(`  - ${error}`);
        } else {
          console.log(
            `OK ${target.name} (${label}): ${actual.functions.size} functions, ` +
            `${actual.types.size} types, ${actual.events.size} events`,
          );
        }
      } catch (error) {
        failed = true;
        console.error(`FAIL ${target.name} (${label}): ${error.message}`);
      }
    }
    if (failed) process.exitCode = 1;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    printUsage();
    process.exitCode = 1;
  }
}

main();
