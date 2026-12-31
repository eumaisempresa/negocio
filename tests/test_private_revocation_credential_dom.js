const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { createClient } = require('../integrada/euplus-course-client.js');
const ROOT = path.join(__dirname, '..');
const TOKEN = 'a'.repeat(64);
const manifest = Array.from({ length: 10 }, (_, index) => ({ course_id: `curso-${String(index + 1).padStart(2, '0')}`, title: `Curso ${index + 1}`, summary: 'Resumo.', objective: 'Objetivo.', module_files: Array.from({ length: 7 }, (_, module) => `curso-${String(index + 1).padStart(2, '0')}-modulo-${module + 1}.json`), final_assessment: { title: 'Prova', challenge: 'Desafio.', rubric: ['critério'] } }));
async function load() {
  const dom = new JSDOM('<!doctype html><main id="app"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button>', { url: 'https://trilhas.example/negocio/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.scrollTo = () => {};
  window.URL.createObjectURL = () => 'blob:local-test';
  window.URL.revokeObjectURL = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.fetch = (url) => url === './data/cursos.json'
    ? Promise.resolve({ ok: true, json: () => Promise.resolve(manifest) })
    : Promise.resolve({ ok: true, json: () => Promise.resolve({ number: Number(String(url).match(/modulo-(\d+)\.json$/)[1]), title: 'Módulo', outcome: 'Resultado.', lesson: 'Aula.', activity: 'Atividade.', book_prompt: 'Pergunta.', quiz: { question: 'Pergunta?', options: ['A'], answer_index: 0, explanation: 'Feedback.' } }) });
  window.EUPlusMF_CERTIFICATE_ENABLED = false;
  window.eval(fs.readFileSync(path.join(ROOT, 'progress.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(ROOT, 'integrada', 'euplus-course-progress.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  window.location.hash = '#certificado/curso-01';
  await new Promise((resolve) => setTimeout(resolve, 20));
  return dom;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('credencial válida é entregue somente em memória, não entra no estado/exportação e revoga sem sessão', async () => {
  const dom = await load();
  try {
    const { window } = dom;
    window.dispatchEvent(new window.CustomEvent('euplus:access-mode-changed', { detail: { mode: 'account', frontId: 'negocio', identityKey: 'account-A' } }));
    assert.equal(window.EUPlusCertificateDelivery.receiveIssueResult({ issued: true, displayRevocationToken: TOKEN }, 'curso-01', 'account-A'), true);
    assert.match(window.document.body.textContent, new RegExp(TOKEN));
    assert.equal(JSON.stringify(window.EUPlusFrontStagingBridge.getLearningState()).includes(TOKEN), false);
    assert.equal(window.location.search, '');
    let received = '';
    window.EUPlusCertificateRevocationClient = { revokeByToken: (value) => { received = value; return { revoked: true }; } };
    const input = window.document.getElementById('revocation-credential-input');
    input.value = TOKEN;
    [...window.document.querySelectorAll('button')].find((button) => button.textContent === 'Revogar exibição pública').click();
    await tick();
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(received, TOKEN);
    assert.match(window.document.body.textContent, /Exibição pública revogada/);
    window.document.getElementById('export-backup').click();
    assert.equal(JSON.stringify(window.EUPlusFrontStagingBridge.getLearningState()).includes(TOKEN), false);
  } finally { dom.window.close(); }
});

test('retorno sem credencial não altera a UI e troca A→B descarta entrega tardia', async () => {
  const dom = await load();
  try {
    const { window } = dom;
    assert.equal(window.EUPlusCertificateDelivery.receiveIssueResult({ issued: true, verificationCode: 'NAO-SECRETO' }, 'curso-01'), false);
    assert.doesNotMatch(window.document.body.textContent, /NAO-SECRETO/);
    const accountToken = 'b'.repeat(64);
    const mode = (value, identityKey = '') => window.dispatchEvent(new window.CustomEvent('euplus:access-mode-changed', { detail: { mode: value, frontId: 'negocio', identityKey } }));
    mode('account', 'account-A');
    mode('temporary');
    assert.equal(window.EUPlusCertificateDelivery.receiveIssueResult({ issued: true, displayRevocationToken: accountToken }, 'curso-01', 'account-A'), false);
    assert.doesNotMatch(window.document.body.textContent, new RegExp(accountToken));
    mode('account', 'account-B');
    assert.equal(window.EUPlusCertificateDelivery.receiveIssueResult({ issued: true, displayRevocationToken: accountToken }, 'curso-01', 'account-A'), false);
    assert.equal(window.EUPlusCertificateDelivery.receiveIssueResult({ issued: true, displayRevocationToken: accountToken }, 'curso-01'), false);
    assert.doesNotMatch(window.document.body.textContent, new RegExp(accountToken));
    mode('temporary');
    mode('account', 'account-A');
    await tick();
    assert.doesNotMatch(window.document.body.textContent, new RegExp(accountToken));
  } finally { dom.window.close(); }
});

test('cliente mantém revogação fechada sem sessão quando a ponte está desabilitada', async () => {
  const client = createClient({ frontId: 'negocio', enabled: false, consent: false });
  assert.equal(client.getSessionToken(), '');
  assert.equal(typeof client.revokeCertificateDisplayByToken, 'function');
  await assert.rejects(() => client.revokeCertificateDisplayByToken(TOKEN), /Sincronização desabilitada/);
  await assert.rejects(() => client.revokeCertificateDisplayByToken('curta'), /credencial reservada/);
});
