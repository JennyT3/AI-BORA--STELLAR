import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('file:') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { generateServiceOutput, LLM_DEFAULT_API_URL, LLM_DEFAULT_MODEL } = await import('./handlers/x402-provider.ts');

const SECRET_KEY = 'sk-test-secret-key-should-never-be-logged';

type WarnLog = string[];

function logger(logs: WarnLog) {
  return { warn: (message: string) => logs.push(message) };
}

function chatCompletion(content: string, extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({
    id: 'chatcmpl-test',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    ...extra,
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function marketingContent() {
  return [
    'MARKETING BRIEF',
    '- Target: agencies and SMBs in LatAm.',
    '- Message: get paid on Stellar in seconds.',
    '- Channels: LinkedIn and WhatsApp.',
    '- Proof: verifiable on-chain splits.',
    '- CTA: try the live demo.',
  ].join('\n');
}

function salesContent() {
  return [
    'SALES SCRIPT',
    ...Array.from({ length: 10 }, (_, index) => `${index + 1}. Script line number ${index + 1} for AI BORA.`),
  ].join('\n');
}

function contractContent() {
  return [
    'SERVICE AGREEMENT (TEMPLATE)',
    '',
    '1. Parties',
    'This Service Agreement is between [Provider Name] and [Client Name], effective [Date].',
    '',
    '2. Services and Payment',
    'Provider delivers [services]. Client pays [amount] USDC on Stellar; transaction hashes prove payment.',
    '',
    '3. Term and Signatures',
    'Either party may terminate with written notice. Provider: __________ Client: __________',
  ].join('\n');
}

test('without an API key the deterministic templates are returned unchanged and fetch is never called', async () => {
  let fetchCalls = 0;
  const logs: WarnLog = [];
  const env = { LLM_API_URL: 'https://llm.example.test/v1/chat/completions' };
  const fetchImpl = (async () => {
    fetchCalls += 1;
    throw new Error('fetch must not be called without a key');
  }) as typeof fetch;

  const marketing = await generateServiceOutput('marketing-plan', { env, fetchImpl, logger: logger(logs) });
  assert.equal(fetchCalls, 0);
  assert.equal(marketing.generatedBy, 'template');
  assert.equal(marketing.model, null);
  assert.equal(marketing.field, 'brief');
  assert.equal(marketing.output, [
    'MARKETING BRIEF',
    '- Target: SMB companies in LatAm that invoice clients and pay collaborators.',
    '- Key message: Instant, transparent payments on Stellar, settled in seconds.',
    '- Channels: LinkedIn, Instagram, and WhatsApp communities.',
    '- Proof point: On-chain 70/30 splits with verifiable transaction hashes.',
    '- CTA: "Try the live demo →"',
  ].join('\n'));
  assert.equal((marketing.content.bullets as string[]).length, 5);
  assert.deepEqual(marketing.content.bullets, marketing.output.split('\n').slice(1).map((line) => line.slice(2)));

  const sales = await generateServiceOutput('sales-script', { env, fetchImpl, logger: logger(logs) });
  assert.equal(sales.generatedBy, 'template');
  assert.equal(sales.field, 'script');
  assert.equal((sales.content.lines as string[]).length, 10);
  assert.equal(sales.output.split('\n').filter((line) => /^\d+\. /.test(line)).length, 10);

  const contract = await generateServiceOutput('contract-draft', { env, fetchImpl, logger: logger(logs) });
  assert.equal(contract.generatedBy, 'template');
  assert.equal(contract.field, 'agreement');
  assert.match(contract.output, /^SERVICE AGREEMENT \(TEMPLATE\)/);
  assert.match(contract.output, /9\. Signatures/);
  assert.equal(contract.content.agreement, contract.output);

  assert.ok(logs.length >= 3);
  assert.ok(logs.every((line) => line.includes('missing_api_key')));
  assert.ok(logs.every((line) => !line.includes(SECRET_KEY)));
});

test('defaults to an OpenAI-compatible Chat Completions call and accepts LLM_API_KEY for all services', async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const logs: WarnLog = [];
  const responses: Record<string, string> = {
    marketing: marketingContent(),
    sales: salesContent(),
    contract: contractContent(),
  };
  let service = 'marketing';
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    return chatCompletion(responses[service]);
  }) as typeof fetch;

  const env = {
    LLM_API_KEY: SECRET_KEY,
    LLM_MODEL: 'test-model-1',
  };

  service = 'marketing';
  const marketing = await generateServiceOutput('marketing-plan', { env, fetchImpl, logger: logger(logs) });
  assert.equal(marketing.generatedBy, 'llm');
  assert.equal(marketing.model, 'test-model-1');
  assert.equal(marketing.field, 'brief');
  assert.match(marketing.output, /^MARKETING BRIEF\n/);
  assert.equal((marketing.content.bullets as string[]).length, 5);
  assert.doesNotMatch(marketing.output, /<bullet/);

  service = 'sales';
  const sales = await generateServiceOutput('sales-script', { env, fetchImpl, logger: logger(logs) });
  assert.equal(sales.generatedBy, 'llm');
  assert.equal(sales.field, 'script');
  assert.equal((sales.content.lines as string[]).length, 10);
  assert.match(sales.output, /^SALES SCRIPT\n1\. /);
  assert.match(sales.output, /10\. /);

  service = 'contract';
  const contract = await generateServiceOutput('contract-draft', { env, fetchImpl, logger: logger(logs) });
  assert.equal(contract.generatedBy, 'llm');
  assert.equal(contract.field, 'agreement');
  assert.equal(contract.output, contractContent());
  assert.equal(contract.content.agreement, contract.output);

  assert.equal(requests.length, 3);
  assert.deepEqual(logs, []);

  const expectedPrompts: Record<number, RegExp> = {
    0: /five-bullet marketing brief/i,
    1: /ten-line sales script/i,
    2: /service agreement template/i,
  };
  for (const [index, { url, init }] of requests.entries()) {
    assert.equal(url, LLM_DEFAULT_API_URL);
    assert.equal(init.method, 'POST');
    assert.equal((init.headers as Record<string, string>).Authorization, `Bearer ${SECRET_KEY}`);
    assert.equal((init.headers as Record<string, string>)['Content-Type'], 'application/json');
    assert.ok(init.signal instanceof AbortSignal);
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, 'test-model-1');
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[1].role, 'user');
    assert.match(body.messages[1].content, expectedPrompts[index]);
    assert.ok(!JSON.stringify(body.messages).includes(SECRET_KEY));
  }
  // The default model is used when LLM_MODEL is omitted.
  service = 'marketing';
  const defaultModel = await generateServiceOutput('marketing-plan', {
    env: { OPENAI_API_KEY: SECRET_KEY },
    fetchImpl,
    logger: logger(logs),
  });
  assert.equal(JSON.parse(String(requests[3].init.body)).model, LLM_DEFAULT_MODEL);
  assert.equal(defaultModel.generatedBy, 'llm');
  assert.equal(defaultModel.model, LLM_DEFAULT_MODEL);
});

test('accepts OPENAI_API_KEY as a fallback and reads env at request time', async () => {
  const keys = ['LLM_API_KEY', 'OPENAI_API_KEY', 'LLM_API_URL', 'LLM_MODEL', 'LLM_TIMEOUT_MS'] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const logs: WarnLog = [];
  let fetchCalls = 0;
  const fetchImpl = (async () => {
    fetchCalls += 1;
    return chatCompletion(marketingContent());
  }) as typeof fetch;

  try {
    for (const key of keys) delete process.env[key];
    const template = await generateServiceOutput('marketing-plan', { fetchImpl, logger: logger(logs) });
    assert.equal(template.generatedBy, 'template');
    assert.equal(fetchCalls, 0);

    process.env.OPENAI_API_KEY = SECRET_KEY;
    process.env.LLM_API_URL = 'https://proxy.example.test/v1/chat/completions';
    process.env.LLM_MODEL = 'dynamic-model';
    const generated = await generateServiceOutput('marketing-plan', { fetchImpl, logger: logger(logs) });
    assert.equal(generated.generatedBy, 'llm');
    assert.equal(generated.model, 'dynamic-model');
    assert.equal(fetchCalls, 1);

    delete process.env.OPENAI_API_KEY;
    const fallbackAgain = await generateServiceOutput('marketing-plan', { fetchImpl, logger: logger(logs) });
    assert.equal(fallbackAgain.generatedBy, 'template');
    assert.equal(fetchCalls, 1);
    assert.ok(logs.some((line) => line.includes('missing_api_key')));
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('falls back to templates with sanitized warnings on HTTP errors, malformed responses and invalid output', async () => {
  const cases: Array<{ name: string; response: () => Response; reason: string }> = [
    {
      name: 'non-ok status',
      response: () => new Response('provider error body contains secret', { status: 429 }),
      reason: 'http_429',
    },
    {
      name: 'invalid json',
      response: () => new Response('not-json', { status: 200 }),
      reason: 'invalid_json',
    },
    {
      name: 'missing choices',
      response: () => new Response(JSON.stringify({ choices: [] }), { status: 200 }),
      reason: 'invalid_response_shape',
    },
    {
      name: 'non-string content',
      response: () => new Response(JSON.stringify({ choices: [{ message: { content: 123 } }] }), { status: 200 }),
      reason: 'invalid_response_shape',
    },
    {
      name: 'oversized output',
      response: () => chatCompletion('x'.repeat(8_001)),
      reason: 'output_too_large',
    },
    {
      name: 'invalid service format',
      response: () => chatCompletion('MARKETING BRIEF\n- only one bullet'),
      reason: 'invalid_service_output',
    },
    {
      name: 'oversized response',
      response: () => new Response('x'.repeat(70_000), { status: 200 }),
      reason: 'response_too_large',
    },
  ];

  for (const testCase of cases) {
    const logs: WarnLog = [];
    const fetchImpl = (async () => testCase.response()) as typeof fetch;
    const result = await generateServiceOutput('marketing-plan', {
      env: { LLM_API_KEY: SECRET_KEY, LLM_MODEL: 'test-model' },
      fetchImpl,
      logger: logger(logs),
    });
    assert.equal(result.generatedBy, 'template', testCase.name);
    assert.equal(result.model, null, testCase.name);
    assert.match(result.output, /^MARKETING BRIEF\n- Target:/, testCase.name);
    assert.equal(logs.length, 1, testCase.name);
    assert.ok(logs[0].includes(testCase.reason), `${testCase.name}: ${logs[0]}`);
    assert.ok(!logs[0].includes(SECRET_KEY), testCase.name);
    assert.ok(!logs[0].includes('provider error body'), testCase.name);
    assert.ok(!logs[0].includes('MARKETING BRIEF'), testCase.name);
  }
});

test('falls back on timeout and network errors without leaking sensitive data', async () => {
  const timeoutLogs: WarnLog = [];
  const timeoutFetch = ((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    assert.ok(signal instanceof AbortSignal);
    signal.addEventListener('abort', () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')));
  })) as typeof fetch;
  const started = Date.now();
  const timedOut = await generateServiceOutput('sales-script', {
    env: { LLM_API_KEY: SECRET_KEY, LLM_TIMEOUT_MS: '15' },
    fetchImpl: timeoutFetch,
    logger: logger(timeoutLogs),
  });
  assert.ok(Date.now() - started < 1000);
  assert.equal(timedOut.generatedBy, 'template');
  assert.match(timedOut.output, /^SALES SCRIPT\n1\. /);
  assert.equal(timeoutLogs.length, 1);
  assert.match(timeoutLogs[0], /timeout/);
  assert.ok(!timeoutLogs[0].includes(SECRET_KEY));

  const networkLogs: WarnLog = [];
  const networkFetch = (async () => {
    throw new TypeError(`network exploded while contacting https://api.example.test?key=${SECRET_KEY}`);
  }) as typeof fetch;
  const network = await generateServiceOutput('contract-draft', {
    env: { LLM_API_KEY: SECRET_KEY },
    fetchImpl: networkFetch,
    logger: logger(networkLogs),
  });
  assert.equal(network.generatedBy, 'template');
  assert.match(network.output, /^SERVICE AGREEMENT \(TEMPLATE\)/);
  assert.equal(networkLogs.length, 1);
  assert.match(networkLogs[0], /network_error/);
  assert.ok(!networkLogs[0].includes(SECRET_KEY));
  assert.ok(!networkLogs[0].includes('api.example.test'));
});

test('invalid LLM_API_URL falls back without making a request', async () => {
  const logs: WarnLog = [];
  let called = false;
  const result = await generateServiceOutput('contract-draft', {
    env: { LLM_API_KEY: SECRET_KEY, LLM_API_URL: 'ftp://bad.example.test' },
    fetchImpl: (async () => {
      called = true;
      return chatCompletion(contractContent());
    }) as typeof fetch,
    logger: logger(logs),
  });
  assert.equal(called, false);
  assert.equal(result.generatedBy, 'template');
  assert.match(result.output, /^SERVICE AGREEMENT \(TEMPLATE\)/);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /invalid_api_url/);
  assert.ok(!logs[0].includes(SECRET_KEY));
});
