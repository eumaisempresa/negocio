const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const ui = require('../integrada/euplus-sync-ui.js');

const empty = { modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} };
const tick = () => new Promise((resolve) => setImmediate(resolve));

function mountWith(client) {
  const dom = new JSDOM('<section id="root"></section>', { url: 'https://negocio.example/' });
  const mounted = ui.mount({ root: dom.window.document.querySelector('#root'), frontId: 'negocio', client, getState: () => empty });
  return { dom, mounted, panel: mounted.panel };
}

async function login(panel, dom, email = 'ana@example.com') {
  panel.querySelector('[data-action="show-login"]').click();
  const form = panel.querySelector('[data-login]');
  form.elements.email.value = email;
  form.elements.email.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  form.querySelector('[data-action="request-login-code"]').click();
  await tick();
  form.elements.code.value = '654321';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

function clientFor(confirmEmailCode, extra = {}) {
  return Object.assign({
    isEnabled: true,
    requestEmailCode: async () => ({}),
    confirmEmailCode,
    setCertificateConsent: async (value) => ({ saved: true, certificateConsent: value, certificateIssueConsent: value }),
    setCertificateDisplayConsent: async (value) => ({ saved: true, certificateDisplayConsent: value }),
    getLearningState: async () => ({ found: false }),
    saveLearningState: async () => ({ saved: true, revision: 1 }),
    clearSession() {},
  }, extra);
}

const account = (id, email) => ({ accountId: id, state: { email, saveProgressConsent: false, newsConsent: false } });

test('DOM: aceitar e revogar emissão só confirma após resposta divergente válida do serviço', async () => {
  const calls = [];
  const { dom, mounted, panel } = mountWith(clientFor(async () => account('a', 'a@example.com'), {
    setCertificateConsent: async (value) => { calls.push(value); return value ? { saved: true, certificateConsent: true, certificateIssueConsent: false } : { saved: true, certificateConsent: false, certificateIssueConsent: false }; },
  }));
  await login(panel, dom); await tick();
  const input = panel.querySelector('[data-certificate-issue]');
  assert.equal(input.checked, false);
  input.click();
  assert.equal(calls.length, 0, 'marcar a caixa não deve salvar');
  panel.querySelector('[data-action="accept-certificate-consent"]').click(); await tick();
  assert.match(panel.querySelector('[data-certificate-issue-status]').textContent, /Não foi possível confirmar/);
  assert.equal(input.checked, true, 'a escolha visual permanece, mas o status não confirma persistência');
  panel.querySelector('[data-action="revoke-certificate-consent"]').click(); await tick();
  assert.match(panel.querySelector('[data-certificate-issue-status]').textContent, /Consentimento de emissão revogado/);
  assert.equal(input.checked, false);
  assert.deepEqual(calls, [true, false]);
  mounted.destroy(); dom.window.close();
});

test('DOM: resposta rejeitada é tratada sem unhandled rejection e não marca consentimento', async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const { dom, mounted, panel } = mountWith(clientFor(async () => account('a', 'a@example.com'), {
    setCertificateConsent: async () => { throw new Error('serviço indisponível'); },
  }));
  await login(panel, dom); await tick();
  panel.querySelector('[data-action="accept-certificate-consent"]').click(); await tick(); await tick();
  assert.match(panel.querySelector('[data-status]').textContent, /Alteração não confirmada/);
  assert.equal(panel.querySelector('[data-certificate-issue]').checked, false);
  assert.equal(unhandled.length, 0);
  process.removeListener('unhandledRejection', onUnhandled);
  mounted.destroy(); dom.window.close();
});

test('DOM: resposta tardia da conta anterior não aparece após logout/login da nova conta', async () => {
  let releaseA;
  const { dom, mounted, panel } = mountWith(clientFor(async (email) => account(email.startsWith('a') ? 'a' : 'b', email), {
    setCertificateConsent: (value) => value === true ? new Promise((resolve) => { releaseA = resolve; }) : Promise.resolve({ saved: true, certificateConsent: false, certificateIssueConsent: false }),
  }));
  await login(panel, dom, 'a@example.com'); await tick();
  panel.querySelector('[data-action="accept-certificate-consent"]').click();
  panel.querySelector('[data-action="logout"]').click();
  await login(panel, dom, 'b@example.com'); await tick();
  releaseA({ saved: true, certificateConsent: true, certificateIssueConsent: true }); await tick();
  assert.match(panel.querySelector('[data-account-label]').textContent, /b@example.com/);
  assert.match(panel.querySelector('[data-certificate-issue-status]').textContent, /Estado não consultado/);
  assert.equal(panel.querySelector('[data-certificate-issue]').checked, false);
  mounted.destroy(); dom.window.close();
});
