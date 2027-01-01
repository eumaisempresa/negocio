const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const ui = require('../integrada/euplus-sync-ui.js');

const empty = { modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} };
function clientStub(calls) {
  let optedIn = false;
  return {
    isEnabled: true,
    setOptIn(value) { optedIn = value === true; calls.push(`opt:${optedIn}`); },
    isOptedIn() { return optedIn; },
    clearSession() { calls.push('clear'); },
    requestRegistrationCode: async () => ({}),
    requestEmailCode: async () => ({}),
    registerAccount: async () => ({ accountId: 'account-a', state: { email: 'a@example.com', saveProgressConsent: true, newsConsent: false } }),
    getLearningState: async () => ({ found: false }),
    saveLearningState: async () => ({ saved: true, revision: 1 }),
    setConsentPreferences: async (saveProgressConsent, newsConsent) => ({ saveProgressConsent, newsConsent }),
  };
}
function setup(calls = []) {
  const dom = new JSDOM('<section id="root"></section>');
  const mounted = ui.mount({ root: dom.window.document.querySelector('#root'), frontId: 'negocio', client: clientStub(calls), getState: () => empty });
  return { dom, mounted };
}
async function register(mounted) {
  const form = mounted.panel.querySelector('[data-register]');
  for (const [name, value] of [['firstName', 'Ana'], ['currentRole', 'Analista'], ['desiredRole', 'Gestora'], ['email', 'a@example.com'], ['code', '123456']]) form.elements[name].value = value;
  form.elements.saveProgress.checked = true;
  form.elements.email.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  form.querySelector('[data-action=\"request-registration-code\"]').click();
  await new Promise((resolve) => setImmediate(resolve));
  form.dispatchEvent(new mounted.panel.ownerDocument.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}
test('logout desativa opt-in antes de limpar a sessão e não depende de reload', async () => {
  const calls = [];
  const { dom, mounted } = setup(calls);
  await register(mounted);
  assert.equal(mounted.coordinator.isOptedIn(), true);
  mounted.panel.querySelector('[data-action="logout"]').click();
  assert.deepEqual(calls.slice(-2), ['opt:false', 'clear']);
  assert.equal(mounted.coordinator.isOptedIn(), false);
  assert.equal(mounted.panel.querySelector('[data-account]').hidden, true);
  assert.match(mounted.panel.querySelector('[data-status]').textContent, /saiu da conta/);
  mounted.destroy(); dom.window.close();
});
test('opt-out invalida operação pendente e impede confirmação tardia', async () => {
  let release;
  const client = { isEnabled: true, setOptIn() {}, isOptedIn: () => true, clearSession() {}, getLearningState: () => Promise.resolve({ found: false }), saveLearningState: () => new Promise((resolve) => { release = resolve; }) };
  const dom = new JSDOM('<section id="root"></section>');
  const mounted = ui.mount({ root: dom.window.document.querySelector('#root'), frontId: 'negocio', client, getState: () => empty });
  mounted.coordinator.optIn();
  const pending = mounted.coordinator.syncAll();
  await new Promise((resolve) => setImmediate(resolve));
  mounted.coordinator.optOut();
  release({ saved: true, revision: 1 });
  assert.deepEqual(await pending, { stale: true });
  mounted.destroy(); dom.window.close();
});
test('cadastro sem código não abre sessão', async () => {
  const { dom, mounted } = setup([]);
  const form = mounted.panel.querySelector('[data-register]');
  for (const [name, value] of [['firstName', 'Ana'], ['currentRole', 'Analista'], ['desiredRole', 'Gestora'], ['email', 'a@example.com']]) form.elements[name].value = value;
  form.elements.email.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  form.querySelector('[data-action=\"request-registration-code\"]').click();
  await new Promise((resolve) => setImmediate(resolve));
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(mounted.panel.querySelector('[data-status]').textContent, /6 dígitos/);
  assert.equal(mounted.panel.querySelector('[data-account]').hidden, true);
  mounted.destroy(); dom.window.close();
});
