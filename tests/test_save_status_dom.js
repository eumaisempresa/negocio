const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const ui = require('../integrada/euplus-sync-ui.js');
const empty = { modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} };
const tick = () => new Promise((resolve) => setImmediate(resolve));
function setup(overrides = {}, extra = {}) {
  const client = Object.assign({ isEnabled: true, setOptIn() {}, isOptedIn: () => true, clearSession() {}, requestRegistrationCode: async () => ({}), registerEmailCode: async () => ({}), registerAccount: async () => ({ accountId: 'a', state: { email: 'a@example.com', saveProgressConsent: true, newsConsent: false } }), getLearningState: async () => ({ found: false }), saveLearningState: async () => ({ saved: true, saveProgressConsent: true, revision: 1 }), setConsentPreferences: async (save, news) => ({ saveProgressConsent: save, newsConsent: news }) }, overrides);
  const dom = new JSDOM('<p id="save-status">Andamento local.</p><section id="root"></section>');
  const mounted = ui.mount(Object.assign({ root: dom.window.document.querySelector('#root'), frontId: 'negocio', client, eventTarget: dom.window, getState: () => empty, title: 'EU+' }, extra));
  return { dom, mounted };
}
async function register(mounted) {
  const form = mounted.panel.querySelector('[data-register]');
  for (const [name, value] of [['firstName', 'Ana'], ['currentRole', 'Analista'], ['desiredRole', 'Gestora'], ['email', 'a@example.com'], ['code', '123456']]) form.elements[name].value = value;
  form.elements.saveProgress.checked = true;
  form.elements.email.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  form.querySelector('[data-action=\"request-registration-code\"]').click();
  await tick();
  form.dispatchEvent(new mounted.panel.ownerDocument.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await tick(); await tick();
}
test('resposta positiva do salvamento atualiza painel e emite confirmação global', async () => { const { dom, mounted } = setup(); const confirmations = []; dom.window.addEventListener('euplus:account-save-confirmed', (event) => confirmations.push(event.detail)); await register(mounted); assert.match(mounted.panel.querySelector('[data-status]').textContent, /sincronizado/); assert.deepEqual(confirmations, [{ frontId: 'negocio', saved: true, saveProgressConsent: true, identityKey: 'a', restored: false }]); mounted.destroy(); dom.window.close(); });
test('restauração remota aplica estado somente com guard atual', async () => { let local = empty; const remote = { modules: { curso: { '1': { passed: true } } }, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} }; const { dom, mounted } = setup({ getLearningState: async () => ({ found: true, revision: 4, state: remote }) }, { getState: () => local, replaceState: (next, guard) => { if (!guard()) return false; local = next; return true; } }); await register(mounted); assert.deepEqual(local, remote); assert.match(mounted.panel.querySelector('[data-status]').textContent, /sincronizado/); mounted.destroy(); dom.window.close(); });
test('falha do servidor não mostra confirmação positiva nem emite evento global', async () => { const { dom, mounted } = setup({ saveLearningState: async () => ({ saved: false }) }); const confirmations = []; dom.window.addEventListener('euplus:account-save-confirmed', (event) => confirmations.push(event.detail)); await register(mounted); assert.match(mounted.panel.querySelector('[data-status]').textContent, /sincronização não confirmada/); assert.deepEqual(confirmations, []); mounted.destroy(); dom.window.close(); });
