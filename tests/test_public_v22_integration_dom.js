const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { createClient } = require('../integrada/euplus-course-client.js');
const ui = require('../integrada/euplus-sync-ui.js');

function bridgeHarness() {
  const calls = [];
  const leaf = { length: 0, frames: [] };
  const bridgeWindow = { length: 1, frames: [leaf] };
  const hostWindow = {
    location: { href: 'http://local.test/negocio/' },
    addEventListener(type, fn) { if (type === 'message') this.listener = fn; },
    removeEventListener() {},
    emit(data) { this.listener({ data, origin: 'https://bridge.test', source: leaf }); },
  };
  const document = {
    createElement() {
      return { contentWindow: bridgeWindow, style: {}, setAttribute() {}, parentNode: null,
        set src(value) { this._src = value; } };
    },
    body: { appendChild(frame) {
      frame.parentNode = this;
      leaf.postMessage = (message, origin) => {
        calls.push({ action: message.action, payload: message.payload, origin });
        let result;
        if (message.action === 'mfRegisterAccount') {
          result = { signedIn: true, sessionToken: 'session-register', state: {
            email: message.payload.email, emailVerified: true,
            saveProgressConsent: message.payload.saveProgressConsent,
            newsConsent: message.payload.newsConsent,
          }, expiresAt: '2099-01-01T00:00:00Z' };
        } else if (message.action === 'mfConfirmEmailCode') {
          result = { signedIn: true, sessionToken: 'session-login', state: {
            email: message.payload.email, emailVerified: true,
            saveProgressConsent: true, newsConsent: false,
          }, expiresAt: '2099-01-01T00:00:00Z' };
        } else if (message.action === 'mfGetLearningState') {
          result = { found: true, revision: 4, state: { modules: { '1': { concluido: true } }, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} } };
        } else if (message.action === 'mfSaveLearningState') {
          result = { saved: true, revision: Number(message.payload.expectedRevision || 0) + 1 };
        } else if (message.action === 'mfSetConsentPreferences') {
          result = { saveProgressConsent: message.payload.saveProgressConsent, newsConsent: message.payload.newsConsent };
        } else {
          result = { sent: true };
        }
        hostWindow.emit({ channel: 'euplus-course-v1', type: 'response', requestId: message.requestId, ok: true, result });
      };
      queueMicrotask(() => hostWindow.emit({ channel: 'euplus-course-v1', type: 'ready' }));
    }, removeChild() {} },
  };
  return { calls, client: createClient({ enabled: true, bridgeUrl: 'https://bridge.test/exec', bridgeOrigin: 'https://bridge.test', frontId: 'negocio', window: hostWindow, document }) };
}

const profile = { firstName: 'Ana', currentRole: 'Analista', desiredRole: 'Gestora', email: 'ana@example.com', whatsapp: '' };

test('V22 registro true/false, login e restauração usam apenas RPCs contratados', async () => {
  const h = bridgeHarness();
  const registeredWithoutSync = await h.client.registerAccount('ana@example.com', '123456', profile, false, false);
  assert.equal(registeredWithoutSync.state.saveProgressConsent, false);
  const registeredWithSync = await h.client.registerAccount('ana@example.com', '123456', profile, true, true);
  assert.equal(registeredWithSync.state.saveProgressConsent, true);
  await h.client.confirmEmailCode('ana@example.com', '654321');
  h.client.setOptIn(true);
  h.client.setSessionToken('session-login');
  await h.client.getLearningState();
  await h.client.saveLearningState({ modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} }, 4);
  assert.equal(h.calls.some((call) => call.action === 'mfConsentLearning'), false);
  assert.deepEqual(Object.keys(h.calls.find((call) => call.action === 'mfRegisterAccount').payload).sort(), ['code', 'email', 'newsConsent', 'profile', 'saveProgressConsent']);
  assert.deepEqual(Object.keys(h.calls.find((call) => call.action === 'mfGetLearningState').payload).sort(), ['frontId', 'sessionToken']);
  assert.deepEqual(Object.keys(h.calls.find((call) => call.action === 'mfSaveLearningState').payload).sort(), ['expectedRevision', 'frontId', 'sessionToken', 'state']);
});

test('V22 bloqueia estado grande e preserva preferências separadas', async () => {
  const h = bridgeHarness();
  h.client.setOptIn(true);
  h.client.setSessionToken('session-login');
  await assert.rejects(h.client.saveLearningState({ text: 'x'.repeat(18001) }, 0), /18\.000/);
  await h.client.setConsentPreferences(false, true);
  const consent = h.calls.find((call) => call.action === 'mfSetConsentPreferences');
  assert.deepEqual(consent.payload, { sessionToken: 'session-login', saveProgressConsent: false, newsConsent: true });
});

test('DOM público oferece cadastro/login sem gate e desmarca opt-ins por padrão', () => {
  const dom = new JSDOM('<section id="root"></section>');
  const client = { isEnabled: true, isOptedIn: () => false, setOptIn() {}, clearSession() {}, requestRegistrationCode: async () => ({}), requestEmailCode: async () => ({}), registerAccount: async () => ({ accountId: 'a', state: { email: 'a@example.com', saveProgressConsent: false, newsConsent: false } }), confirmEmailCode: async () => ({ accountId: 'a', state: { email: 'a@example.com', saveProgressConsent: false, newsConsent: false } }) };
  const mounted = ui.mount({ root: dom.window.document.querySelector('#root'), client, frontId: 'negocio', getState: () => ({ modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} }) });
  assert.equal(mounted.panel.querySelector('[data-register]').hidden, false);
  assert.equal(mounted.panel.querySelector('input[name="saveProgress"]').checked, false);
  assert.equal(mounted.panel.querySelector('input[name="newsConsent"]').checked, false);
  assert.match(mounted.panel.textContent, /estudar sem cadastro/i);
  mounted.destroy();
  dom.window.close();
});
