'use strict';
const assert = require('node:assert/strict');

const origin = 'https://chainwhisper.app';
const commonHeaders = ['apikey', 'authorization', 'content-type', 'x-client-info'];
const uploadHeaders = [
  'blob-id', 'ciphertext-sha256', 'confirmation-token-hash', 'kind', 'mime', 'owner', 'plaintext-size',
  'encrypted-size', 'target', 'issued-at', 'expires-at', 'protocol', 'contract', 'session-token'
].map(name => 'x-chat-image-' + name);
const split = value => String(value ?? '').toLowerCase().split(',').map(part => part.trim()).filter(Boolean);

async function main() {
  const routes = [];
  for (const action of ['session', 'upload', 'confirm']) {
    const name = 'chat-image-' + action;
    const url = 'https://ousgmjyajyorywpqbdkf.supabase.co/functions/v1/' + name;
    const requiredHeaders = action === 'upload' ? [...commonHeaders, ...uploadHeaders] : commonHeaders;
    const options = await fetch(url, {
      method: 'OPTIONS', redirect: 'error', signal: AbortSignal.timeout(9000),
      headers: { origin, 'access-control-request-method': 'POST',
        'access-control-request-headers': requiredHeaders.join(', ') }
    });
    const allowedOrigin = options.headers.get('access-control-allow-origin');
    const allowedHeaders = split(options.headers.get('access-control-allow-headers'));
    const allowedMethods = split(options.headers.get('access-control-allow-methods'));
    assert.equal(options.status, 200, name + ' preflight HTTP');
    assert.equal(await options.text(), 'ok', name + ' preflight body');
    assert(allowedOrigin === '*' || allowedOrigin === origin, name + ' preflight origin');
    assert(allowedMethods.includes('post') && allowedMethods.includes('options'), name + ' preflight methods');
    assert(requiredHeaders.every(header => allowedHeaders.includes(header)), name + ' browser header coverage');

    const get = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(9000), headers: { origin } });
    assert.equal(get.status, 405, name + ' method rejection HTTP');
    assert.equal(get.headers.get('access-control-allow-origin'), allowedOrigin, name + ' method rejection CORS');
    assert.equal((await get.json()).error, 'Method not allowed.', name + ' method rejection');
    routes.push({ name, optionsStatus: options.status, requiredHeaders, allowedOrigin, allowedMethods, getStatus: get.status });
  }
  console.log(JSON.stringify({ observedAt: new Date().toISOString(), origin, routes }, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
