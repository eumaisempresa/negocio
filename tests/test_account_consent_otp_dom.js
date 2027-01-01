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
    setConsentPreferences: async (saveProgressConsent, newsConsent) => ({ saved: true, saveProgressConsent, newsConsent }),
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

test('resposta sem saved=true ou divergente não opta nem anuncia sucesso', async () => {
  for (const response of [
    { saved: false, saveProgressConsent: true, newsConsent: false },
    { saved: true, saveProgressConsent: false, newsConsent: false },
  ]) {
    const { dom, mounted } = mount({ setConsentPreferences: async () => response });
    const events = [];
    dom.window.addEventListener('euplus:account-consent-changed', (event) => events.push(event.detail));
    await register(mounted, dom, false);
    mounted.panel.querySelector('[data-save-progress]').checked = true;
    mounted.panel.querySelector('[data-action="save-preferences"]').click();
    await tick();
    assert.equal(events.length, 0);
    assert.equal(mounted.coordinator.isOptedIn(), false);
    assert.match(mounted.panel.querySelector('[data-status]').textContent, /Preferências não salvas/);
    mounted.destroy(); dom.window.close();
  }
});

test('resposta tardia após logout não opta nem emite evento', async () => {
  let release;
  const { dom, mounted } = mount({ setConsentPreferences: () => new Promise((resolve) => { release = resolve; }) });
  const events = [];
  dom.window.addEventListener('euplus:account-consent-changed', (event) => events.push(event.detail));
  await register(mounted, dom, false);
  mounted.panel.querySelector('[data-save-progress]').checked = true;
  mounted.panel.querySelector('[data-action="save-preferences"]').click();
  await tick();
  mounted.panel.querySelector('[data-action="logout"]').click();
  release({ saved: true, saveProgressConsent: true, newsConsent: false });
  await tick(); await tick();
  assert.equal(events.length, 0);
  assert.equal(mounted.coordinator.isOptedIn(), false);
  assert.match(mounted.panel.querySelector('[data-status]').textContent, /saiu da conta/);
  mounted.destroy(); dom.window.close();
});

test('resposta tardia após troca de conta ou destroy não emite evento', async () => {
  let release;
  const { dom, mounted } = mount({
    setConsentPreferences: () => new Promise((resolve) => { release = resolve; }),
    confirmEmailCode: async () => ({ accountId: 'b', state: { email: 'b@example.com', saveProgressConsent: false, newsConsent: false } }),
  });
  const events = [];
  dom.window.addEventListener('euplus:account-consent-changed', (event) => events.push(event.detail));
  await register(mounted, dom, false);
  mounted.panel.querySelector('[data-save-progress]').checked = true;
  mounted.panel.querySelector('[data-action="save-preferences"]').click();
  await tick();
  mounted.panel.querySelector('[data-action="logout"]').click();
  mounted.panel.querySelector('[data-action="show-login"]').click();
  const login = mounted.panel.querySelector('[data-login]');
  login.elements.email.value = 'b@example.com'; login.elements.code.value = '654321';
  login.querySelector('[data-action="request-login-code"]').click();
  await tick();
  login.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(); await tick();
  release({ saved: true, saveProgressConsent: true, newsConsent: false });
  await tick();
  assert.equal(events.length, 0);
  mounted.destroy(); dom.window.close();

  let destroyRelease;
  const second = mount({ setConsentPreferences: () => new Promise((resolve) => { destroyRelease = resolve; }) });
  await register(second.mounted, second.dom, false);
  second.mounted.panel.querySelector('[data-save-progress]').checked = true;
  second.mounted.panel.querySelector('[data-action="save-preferences"]').click();
  await tick();
  second.mounted.destroy();
  destroyRelease({ saved: true, saveProgressConsent: true, newsConsent: false });
  await tick();
  second.dom.window.close();
});

test('preferências bloqueiam submissão oposta concorrente até a confirmação e sync terminarem', async () => {
  let release;
  let preferenceCalls = 0;
  let learningSaves = 0;
  const { dom, mounted } = mount({
    setConsentPreferences: (saveProgressConsent, newsConsent) => {
      preferenceCalls += 1;
      if (preferenceCalls > 1) return Promise.resolve({ saved: true, saveProgressConsent, newsConsent });
      return new Promise((resolve) => { release = () => resolve({ saved: true, saveProgressConsent, newsConsent }); });
    },
    getLearningState: async () => ({ found: false }),
    saveLearningState: async () => { learningSaves += 1; return { saved: true, revision: learningSaves }; },
  });
  const events = [];
  dom.window.addEventListener('euplus:account-consent-changed', (event) => events.push(event.detail));
  await register(mounted, dom, false);
  const save = mounted.panel.querySelector('[data-save-progress]');
  const news = mounted.panel.querySelector('[data-news]');
  const button = mounted.panel.querySelector('[data-action="save-preferences"]');
  save.checked = true;
  button.click();
  assert.equal(button.disabled, true);
  assert.equal(save.disabled, true);
  assert.equal(news.disabled, true);
  button.click();
  assert.equal(preferenceCalls, 1);
  assert.equal(events.length, 0);
  assert.equal(learningSaves, 0);

  release();
  await tick(); await tick(); await tick();
  assert.equal(events.length, 1);
  assert.equal(events[0].saveProgressConsent, true);
  assert.equal(learningSaves, 1);
  assert.equal(button.disabled, false);
  assert.equal(save.disabled, false);

  save.checked = false;
  mounted.panel.querySelector('[data-action="save-preferences"]').click();
  await tick(); await tick();
  assert.equal(preferenceCalls, 2);
  assert.equal(events.at(-1).saveProgressConsent, false);
  assert.equal(learningSaves, 1);
  assert.equal(mounted.coordinator.isOptedIn(), false);
  mounted.destroy(); dom.window.close();
});
