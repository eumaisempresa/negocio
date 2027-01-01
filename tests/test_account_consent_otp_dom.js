const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const ui = require('../integrada/euplus-sync-ui.js');

const empty = { modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} };
const tick = () => new Promise((resolve) => setImmediate(resolve));

function mount(overrides = {}, accountState = { email: 'ana@example.com', saveProgressConsent: false, newsConsent: false }) {
  const calls = [];
  const dom = new JSDOM('<section id="root"></section>');
  const client = Object.assign({
    isEnabled: true,
    setOptIn() {},
    isOptedIn: () => false,
    clearSession() {},
    requestRegistrationCode: async (email) => { calls.push(['registration-code', email]); return {}; },
    requestEmailCode: async (email) => { calls.push(['login-code', email]); return {}; },
    registerAccount: async () => ({ accountId: 'a', state: accountState }),
    confirmEmailCode: async () => ({ accountId: 'a', state: accountState }),
    getLearningState: async () => ({ found: false }),
    saveLearningState: async () => ({ saved: true, revision: 1 }),
    setConsentPreferences: async (saveProgressConsent, newsConsent) => ({ saveProgressConsent, newsConsent }),
  }, overrides);
  const mounted = ui.mount({ root: dom.window.document.querySelector('#root'), frontId: 'negocio', client, eventTarget: dom.window, getState: () => empty });
  return { dom, mounted, client, calls };
}

async function register(mounted, dom, saveProgress = false) {
  const form = mounted.panel.querySelector('[data-register]');
  for (const [name, value] of [['firstName', 'Ana'], ['currentRole', 'Analista'], ['desiredRole', 'Gestora'], ['email', 'ana@example.com'], ['code', '123456']]) form.elements[name].value = value;
  form.elements.saveProgress.checked = saveProgress;
  form.elements.email.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  form.querySelector('[data-action="request-registration-code"]').click();
  await tick();
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(); await tick();
}

test('opt-in e opt-out confirmados emitem estado semântico de salvamento', async () => {
  const { dom, mounted } = mount();
  const events = [];
  dom.window.addEventListener('euplus:account-consent-changed', (event) => events.push(event.detail));
  await register(mounted, dom, false);
  const save = mounted.panel.querySelector('[data-save-progress]');
  save.checked = true;
  mounted.panel.querySelector('[data-action="save-preferences"]').click();
  await tick(); await tick();
  assert.equal(events.at(-1).saveProgressConsent, true);
  save.checked = false;
  mounted.panel.querySelector('[data-action="save-preferences"]').click();
  await tick();
  assert.equal(events.at(-1).saveProgressConsent, false);
  mounted.destroy(); dom.window.close();
});

test('falha ao salvar preferência não emite confirmação de opt-in/out', async () => {
  const { dom, mounted } = mount({ setConsentPreferences: async () => { throw new Error('indisponível'); } });
  const events = [];
  dom.window.addEventListener('euplus:account-consent-changed', (event) => events.push(event.detail));
  await register(mounted, dom, false);
  mounted.panel.querySelector('[data-save-progress]').checked = true;
  mounted.panel.querySelector('[data-action="save-preferences"]').click();
  await tick();
  assert.equal(events.length, 0);
  assert.match(mounted.panel.querySelector('[data-status]').textContent, /Preferências não salvas/);
  mounted.destroy(); dom.window.close();
});

test('OTP de cadastro pendente só vale para o mesmo e-mail solicitado', async () => {
  let registered = 0;
  const { dom, mounted, calls } = mount({ registerAccount: async () => { registered += 1; return { accountId: 'a', state: { email: 'ana@example.com', saveProgressConsent: false, newsConsent: false } }; } });
  const form = mounted.panel.querySelector('[data-register]');
  for (const [name, value] of [['firstName', 'Ana'], ['currentRole', 'Analista'], ['desiredRole', 'Gestora'], ['email', 'ana@example.com'], ['code', '123456']]) form.elements[name].value = value;
  form.elements.email.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  form.querySelector('[data-action="request-registration-code"]').click();
  await tick();
  form.elements.email.value = 'outra@example.com';
  form.elements.email.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  assert.equal(registered, 0);
  assert.match(mounted.panel.querySelector('[data-status]').textContent, /Solicite novamente o código para este e-mail/);
  assert.deepEqual(calls.filter((call) => call[0] === 'registration-code'), [['registration-code', 'ana@example.com']]);
  mounted.destroy(); dom.window.close();
});
