const assert = require('node:assert/strict');
const test = require('node:test');
const { createClient } = require('../integrada/euplus-course-client.js');

function makeBridge() {
  const listeners = new Set();
  const leaf = { length: 0, frames: [] };
  const frameWindow = { length: 1, frames: [leaf] };
  const calls = [];
  const hostWindow = {
    location: { href: 'https://local.test/negocio/' },
    addEventListener(type, listener) { if (type === 'message') listeners.add(listener); },
    removeEventListener(type, listener) { if (type === 'message') listeners.delete(listener); },
    emit(data) { listeners.forEach((listener) => listener({ data, origin: 'https://bridge.test', source: leaf })); },
  };
  const document = {
    createElement() {
      return { contentWindow: frameWindow, setAttribute() {}, style: {}, parentNode: null,
        set src(value) { this._src = value; } };
    },
    body: { appendChild(frame) {
      frame.parentNode = this;
      leaf.postMessage = (message, origin) => calls.push({ message, origin });
      queueMicrotask(() => hostWindow.emit({ channel: 'euplus-course-v1', type: 'ready' }));
    }, removeChild() {} },
  };
  return {
    calls,
    client: createClient({ enabled: true, bridgeUrl: 'https://bridge.test/bridge', bridgeOrigin: 'https://bridge.test', frontId: 'negocio', window: hostWindow, document }),
    respond(index, result) {
      const request = calls[index];
      assert.ok(request, `request ${index} ausente`);
      hostWindow.emit({ channel: 'euplus-course-v1', type: 'response', requestId: request.message.requestId, ok: true, result });
    },
  };
}

function consentResult(payload) {
  return { saved: true, saveProgressConsent: payload.saveProgressConsent, newsConsent: payload.newsConsent };
}

test('consentimento tardio após logout não altera a sessão encerrada', async () => {
  const bridge = makeBridge();
  const client = bridge.client;
  client.setSessionToken('session-a', { saveProgressConsent: false, newsConsent: false });
  const pending = client.setConsentPreferences(true, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(bridge.calls.length, 1);
  client.clearSession();
  await assert.rejects(pending, /Sessão encerrada/);
  bridge.respond(0, consentResult(bridge.calls[0].message.payload));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getSessionToken(), '');
  assert.equal(client.getAccountState(), null);
  assert.equal(client.isOptedIn(), false);
});

test('resposta tardia da identidade anterior não muta a nova identidade', async () => {
  const bridge = makeBridge();
  const client = bridge.client;
  client.setSessionToken('session-a', { saveProgressConsent: false, newsConsent: false });
  const pending = client.setConsentPreferences(true, true);
  await new Promise((resolve) => setImmediate(resolve));
  client.setSessionToken('session-b', { saveProgressConsent: false, newsConsent: false });
  await assert.rejects(pending, /Identidade alterada/);
  bridge.respond(0, consentResult(bridge.calls[0].message.payload));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.getSessionToken(), 'session-b');
  assert.deepEqual(client.getAccountState(), { saveProgressConsent: false, newsConsent: false });
  assert.equal(client.isOptedIn(), false);
});

test('escolhas concorrentes são serializadas e somente a última resposta pode atualizar a sessão', async () => {
  const bridge = makeBridge();
  const client = bridge.client;
  client.setSessionToken('session-a', { saveProgressConsent: false, newsConsent: false });
  const first = client.setConsentPreferences(true, false);
  const second = client.setConsentPreferences(false, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(bridge.calls.length, 1);
  bridge.respond(0, consentResult(bridge.calls[0].message.payload));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(bridge.calls.length, 2);
  assert.equal(bridge.calls[1].message.payload.saveProgressConsent, false);
  assert.equal(bridge.calls[1].message.payload.newsConsent, true);
  bridge.respond(1, consentResult(bridge.calls[1].message.payload));
  await Promise.all([first, second]);
  assert.deepEqual(client.getAccountState(), { saveProgressConsent: false, newsConsent: true });
  assert.equal(client.isOptedIn(), false);
});
