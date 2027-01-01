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
          result = { saved: true, saveProgressConsent: message.payload.saveProgressConsent, newsConsent: message.payload.newsConsent };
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
  const login = await h.client.confirmEmailCode('ana@example.com', '654321');
  assert.equal(login.state.saveProgressConsent, true);
  assert.equal(h.client.setOptIn(true), true);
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


test('integração DOM real isola contas, não condiciona estudo ao consentimento e recarrega conflito V22', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dom = new JSDOM('<!doctype html><main id="app" tabindex="-1"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button><section id="euplus-sync-root"></section><section id="euplus-legacy-recovery"></section>', { url: 'http://local.test/negocio/', runScripts: 'outside-only' });
  const { window } = dom;
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.fetch = () => new Promise(() => {});
  window.EUPlusMF_STAGING_ENABLED = true;
  window.EUPlusMF_BRIDGE_URL = 'https://bridge.test/exec';
  window.EUPlusMF_BRIDGE_ORIGIN = 'https://bridge.test';
  window.EUPlusMF_SITE_ORIGIN = 'http://local.test';
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'progress.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'integrada', 'euplus-course-progress.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'integrada', 'euplus-course-client.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'integrada', 'euplus-sync-ui.js'), 'utf8'));
  const calls = [];
  let account = 'a';
  let conflictOnce = true;
  const leaf = { length: 0, frames: [] };
  const bridgeWindow = { length: 1, frames: [leaf] };
  const host = window;
  const originalCreate = window.document.createElement.bind(window.document);
  window.document.createElement = function (tag) {
    if (tag !== 'iframe') return originalCreate(tag);
    const frame = originalCreate(tag);
    Object.defineProperty(frame, 'contentWindow', { value: bridgeWindow });
    return frame;
  };
  const appendChild = window.document.body.appendChild.bind(window.document.body);
  window.document.body.appendChild = function (node) {
    const result = appendChild(node);
    if (node && node.tagName === 'IFRAME') queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', { data: { channel: 'euplus-course-v1', type: 'ready' }, origin: 'https://bridge.test', source: leaf })));
    return result;
  };
  const onMessage = (event) => {
    const m = event.data;
    if (!m || m.channel !== 'euplus-course-v1') return;
    if (m.type === 'ready') return;
  };
  host.addEventListener('message', onMessage);
  leaf.postMessage = (message, origin) => {
    calls.push({ action: message.action, payload: message.payload, origin });
    let result;
    if (message.action === 'mfRegisterAccount') result = { signedIn: true, sessionToken: 'session-a', accountId: 'a', state: { email: message.payload.email, saveProgressConsent: message.payload.saveProgressConsent, newsConsent: message.payload.newsConsent } };
    else if (message.action === 'mfSetConsentPreferences') result = { saved: true, saveProgressConsent: message.payload.saveProgressConsent, newsConsent: message.payload.newsConsent };
    else if (message.action === 'mfGetLearningState') result = { found: true, revision: 8, state: { modules: { remote: { passed: true } }, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} } };
    else if (message.action === 'mfSaveLearningState' && conflictOnce) { conflictOnce = false; host.dispatchEvent(new window.MessageEvent('message', { data: { channel: 'euplus-course-v1', type: 'response', requestId: message.requestId, ok: false, error: { message: 'Conflito de revisão; recarregue o andamento.' } }, origin, source: leaf })); return; }
    else result = { saved: true, revision: 9 };
    host.dispatchEvent(new window.MessageEvent('message', { data: { channel: 'euplus-course-v1', type: 'response', requestId: message.requestId, ok: true, result }, origin, source: leaf }));
  };
  // Mount through the real adapter, with the real client and UI scripts.
  const script = window.document.createElement('script');
  script.dataset.frontId = 'negocio';
  Object.defineProperty(window.document, 'currentScript', { configurable: true, value: script });
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'euplus-sync-adapter.js'), 'utf8'));
  window.dispatchEvent(new window.MessageEvent('message', { data: { channel: 'euplus-course-v1', type: 'ready' }, origin: 'https://bridge.test', source: leaf }));
  const root = window.document.getElementById('euplus-sync-root');
  assert.ok(root.querySelector('[data-register]'));
  const reg = root.querySelector('[data-register]');
  for (const [name, value] of [['firstName', 'Ana'], ['currentRole', 'Analista'], ['desiredRole', 'Gestora'], ['email', 'ana@example.com'], ['code', '123456']]) reg.elements[name].value = value;
  reg.elements.saveProgress.checked = false;
  reg.elements.email.dispatchEvent(new window.Event('input', { bubbles: true }));
  reg.querySelector('[data-action="request-registration-code"]').click();
  await new Promise((resolve) => setImmediate(resolve));
  reg.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(window.EUPlusFrontStagingBridge.getMode(), 'account');
  assert.match(window.document.getElementById('save-status').textContent, /cadastro recebido|não está sendo salvo|Cadastro ativo/i);
  window.EUPlusFrontStagingBridge.replaceLearningState({ modules: { remote: { passed: true } }, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} });
  const prefs = root.querySelector('[data-save-progress]');
  prefs.checked = true;
  root.querySelector('[data-action="save-preferences"]').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.some((x) => x.action === 'mfSetConsentPreferences'), true);
  assert.equal(calls.some((x) => x.action === 'mfSaveLearningState' && Object.prototype.hasOwnProperty.call(x.payload, 'consent')), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(root.textContent, /conflito de revisão|andamento seguro recarregado/i);
  const beforeSwitch = window.EUPlusFrontStagingBridge.getLearningState();
  assert.ok(beforeSwitch.modules && beforeSwitch.modules.remote);
  window.dispatchEvent(new window.CustomEvent('euplus:access-mode-changed', { detail: { mode: 'account', frontId: 'negocio', identityKey: 'b' } }));
  assert.equal(window.EUPlusFrontStagingBridge.getLearningState().modules.remote, undefined);
  root.querySelector('[data-action="logout"]').click();
  assert.equal(window.EUPlusFrontStagingBridge.getMode(), 'public');
  assert.equal(JSON.stringify(window.EUPlusFrontStagingBridge.getLearningState().modules), '{}');
  assert.equal(calls.every((x) => !Object.prototype.hasOwnProperty.call(x.payload || {}, 'consent')), true);
  host.removeEventListener('message', onMessage);
  // A ponte mockada usa uma janela filha sintética; o jsdom não consegue fechá-la.
});
