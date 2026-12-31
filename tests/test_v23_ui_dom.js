const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const PROGRESS = fs.readFileSync(path.join(ROOT, 'progress.js'), 'utf8');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const COURSE_ID = 'curso-01';
const TEXT = 'Entrega oficial com evidências, contexto, decisão aplicada e próximo teste de baixo risco. '.repeat(3);
const JUSTIFICATION = 'Justificativa oficial com critérios, incertezas, fonte e decisão proporcional. '.repeat(2);

function fetchLocal(input) {
  const url = new URL(String(input), 'http://local.test/negocio/');
  if (!url.pathname.startsWith('/negocio/data/')) return Promise.reject(new Error('rede bloqueada'));
  const file = path.join(ROOT, url.pathname.replace('/negocio/', ''));
  return Promise.resolve({ ok: true, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) });
}

async function domWithClient(client, certificateEnabled = false, courseOverride = null) {
  const dom = new JSDOM('<!doctype html><main id="app"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button>', {
    url: `http://local.test/negocio/#prova/${COURSE_ID}`, runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const { window } = dom;
  window.fetch = courseOverride ? async (input) => {
    const response = await fetchLocal(input);
    if (!String(input).includes('/data/cursos.json')) return response;
    const manifest = await response.json();
    return { ok: true, json: async () => manifest.map((course) => course.course_id === COURSE_ID ? { ...course, ...courseOverride } : course) };
  } : fetchLocal;
  window.confirm = () => false;
  window.URL.createObjectURL = () => 'blob:local-test';
  window.URL.revokeObjectURL = () => {};
  window.EUPlusMF_STAGING_ENABLED = true;
  window.EUPlusMF_CERTIFICATE_ENABLED = certificateEnabled;
  window.EUPlusV23Client = client;
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  vm.runInContext(PROGRESS, dom.getInternalVMContext());
  vm.runInContext(APP, dom.getInternalVMContext());
  for (let i = 0; i < 100 && !window.document.querySelector('[data-action="start-final-assessment"], button.button-primary'); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.ok(window.document.querySelector('.assessment-card'));
  await new Promise((r) => setTimeout(r, 100));
  return dom;
}

function clientMock(overrides = {}) {
  const calls = [];
  const client = {
    getSessionToken: () => 'session-dom',
    getFinalAssessment: async (courseId) => ({ available: true, mode: 'legacy_written', frontId: 'negocio', courseId, title: 'Prova oficial', challenge: 'Desafio oficial', deliverable: 'Entrega oficial', rubric: [{ criterion: 'C1', description: 'Critério oficial 1' }, { criterion: 'C2', description: 'Critério oficial 2' }, { criterion: 'C3', description: 'Critério oficial 3' }], minTextChars: 150, minJustificationChars: 80, passScore: 70 }),
    startFinalAssessment: async (courseId) => { calls.push(['start', courseId]); return { started: true, attemptToken: 'a'.repeat(64), expiresAt: '2026-12-31T14:09:19.000Z' }; },
    submitFinalAssessment: async (courseId, token, fields) => { calls.push(['submit', courseId, token, fields]); return { submitted: true, passed: true, score: 70 }; },
    ...overrides,
  };
  client.calls = calls;
  return client;
}

test('DOM V23: iniciar guarda attemptToken em memória e submissão só aprova resposta remota', async () => {
  const client = clientMock();
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    const start = Array.from(window.document.querySelectorAll('button')).find((b) => /Iniciar avaliação oficial/.test(b.textContent));
    assert.ok(start);
    start.click();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(client.calls[0]?.[0], 'start', `chamadas após iniciar: ${JSON.stringify(client.calls)}`);
    window.document.querySelector(`#assessment-${COURSE_ID}`).value = TEXT;
    window.document.querySelector(`#assessment-justification-${COURSE_ID}`).value = JUSTIFICATION;
    [7, 7, 7].forEach((score, i) => { const input = window.document.querySelector(`#assessment-score-${COURSE_ID}-${i}`); input.value = String(score); input.dispatchEvent(new window.Event('change', { bubbles: true })); });
    const submit = Array.from(window.document.querySelectorAll('button')).find((b) => /Enviar avaliação oficial/.test(b.textContent));
    assert.ok(submit, Array.from(window.document.querySelectorAll('button')).map((b) => b.textContent).join(' | '));
    submit.click();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(client.calls[0][0], 'start');
    assert.equal(client.calls[1][0], 'submit');
    assert.equal(client.calls[1][2], 'a'.repeat(64));
    assert.match(window.document.querySelector('.assessment-card').textContent, /Avaliação oficial aprovada/);
  } finally { dom.window.close(); }
});

test('DOM V23: falha remota e score local não liberam aprovação', async () => {
  const client = clientMock({ submitFinalAssessment: async () => ({ submitted: true, passed: false, score: 100 }) });
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    Array.from(window.document.querySelectorAll('button')).find((b) => /Iniciar avaliação oficial/.test(b.textContent)).click();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(client.calls[0]?.[0], 'start', `chamadas após iniciar: ${JSON.stringify(client.calls)}`);
    window.document.querySelector(`#assessment-${COURSE_ID}`).value = TEXT;
    window.document.querySelector(`#assessment-justification-${COURSE_ID}`).value = JUSTIFICATION;
    [10, 10, 10].forEach((score, i) => { const input = window.document.querySelector(`#assessment-score-${COURSE_ID}-${i}`); input.value = String(score); input.dispatchEvent(new window.Event('change', { bubbles: true })); });
    const submit = Array.from(window.document.querySelectorAll('button')).find((b) => /Enviar avaliação oficial/.test(b.textContent));
    assert.ok(submit, Array.from(window.document.querySelectorAll('button')).map((b) => b.textContent).join(' | '));
    submit.click();
    await new Promise((r) => setTimeout(r, 50));
    assert.match(window.document.querySelector('.assessment-card').textContent, /nenhum estado local cria aprovação|Iniciar avaliação oficial/);
    assert.equal(window.EUPlusFrontStagingBridge.getLearningState().assessments[COURSE_ID]?.completed, false);
    assert.equal(window.EUPlusFrontStagingBridge.getLearningState().assessments[COURSE_ID]?.officialPassed, false);
  } finally { dom.window.close(); }
});

test('DOM gate falso: prova oficial continua disponível, certificado não chama status/consent/issue', async () => {
  const client = clientMock({
    getCourseCertificationStatus: async (...args) => { client.calls.push(['status', ...args]); },
    setCertificateConsent: async (...args) => { client.calls.push(['consent', ...args]); },
    setCertificateDisplayConsent: async (...args) => { client.calls.push(['display-consent', ...args]); },
    issueCourseCertificate: async (...args) => { client.calls.push(['issue', ...args]); },
  });
  const dom = await domWithClient(client, false);
  try {
    const { window } = dom;
    const start = Array.from(window.document.querySelectorAll('button')).find((b) => /Iniciar avaliação oficial/.test(b.textContent));
    assert.ok(start);
    start.click();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(client.calls[0]?.[0], 'start');
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(window.document.querySelector(`#certificate-name-${COURSE_ID}`), null);
    assert.match(window.document.querySelector('.certificate-disabled').textContent, /serviço de certificados está desligado/i);
    window.document.querySelectorAll('button:not([disabled])').forEach((button) => button.click());
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(client.calls.some((call) => ['status', 'consent', 'display-consent', 'issue'].includes(call[0])), false);
  } finally { dom.window.close(); }
});

test('DOM certificado: nome completo é obrigatório quando o serviço está ativo', async () => {
  const dom = await domWithClient(clientMock(), true);
  try {
    dom.window.location.hash = `#certificado/${COURSE_ID}`;
    dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    const input = dom.window.document.querySelector(`#certificate-name-${COURSE_ID}`);
    assert.equal(input.required, true);
    assert.equal(input.getAttribute('aria-required'), 'true');
    assert.match(dom.window.document.querySelector(`label[for="certificate-name-${COURSE_ID}"]`).textContent, /Nome completo/i);
  } finally { dom.window.close(); }
});

test('DOM certificado: corrida de salvar aceite não libera emissão antes de saved=true', async () => {
  let resolveConsent;
  const client = clientMock({
    setCertificateConsent: async () => new Promise((resolve) => { resolveConsent = resolve; }),
    setCertificateDisplayConsent: async (value) => ({ saved: true, certificateDisplayConsent: value }),
    getCourseCertificationStatus: async () => ({ eligible: true, finalAssessment: { submitted: true, complete: true, passed: true, score: 70 } }),
    issueCourseCertificate: async (...args) => { client.calls.push(['issue', ...args]); return { issued: true, verificationCode: 'EU-1', issuedAt: '2026-12-29T00:00:00Z', printedName: 'Ana Silva' }; },
  });
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    const input = window.document.querySelector(`#certificate-name-${COURSE_ID}`);
    input.value = 'Ana Silva';
    const consent = window.document.querySelector(`#certificate-consent-${COURSE_ID}`);
    consent.checked = true;
    const buttons = Array.from(window.document.querySelectorAll('button'));
    buttons.find((b) => /Salvar aceite de emissão/.test(b.textContent)).click();
    buttons.find((b) => /Solicitar emissão/.test(b.textContent)).click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(client.calls.some((call) => call[0] === 'issue'), false);
    resolveConsent({ saved: true, certificateConsent: true, certificateIssueConsent: true });
    await new Promise((r) => setTimeout(r, 20));
    buttons.find((b) => /Solicitar emissão/.test(b.textContent)).click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(client.calls.some((call) => call[0] === 'issue'), true);
    assert.equal(window.document.querySelector(`#certificate-progress-consent-${COURSE_ID}`), null);
    assert.equal(client.calls.some((call) => call[0] === 'display-consent' && call[1] === true), false);
  } finally { dom.window.close(); }
});

test('DOM certificado: nota oficial acima de 100 bloqueia emissão privada', async () => {
  const client = clientMock({
    setCertificateConsent: async (value) => ({ saved: true, certificateConsent: value, certificateIssueConsent: value }),
    getCourseCertificationStatus: async () => ({ eligible: true, finalAssessment: { submitted: true, complete: true, passed: true, score: 101 } }),
    issueCourseCertificate: async (...args) => { client.calls.push(['issue', ...args]); return { issued: true, verificationCode: 'EU-INVALID', issuedAt: '2026-12-29T00:00:00Z', printedName: 'Ana Silva' }; },
  });
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    window.document.querySelector(`#certificate-name-${COURSE_ID}`).value = 'Ana Silva';
    window.document.querySelector(`#certificate-consent-${COURSE_ID}`).checked = true;
    const find = (pattern) => Array.from(window.document.querySelectorAll('button')).find((b) => pattern.test(b.textContent));
    find(/Salvar aceite de emissão/).click(); await new Promise((r) => setTimeout(r, 10));
    find(/Solicitar emissão/).click(); await new Promise((r) => setTimeout(r, 20));
    assert.equal(client.calls.some((call) => call[0] === 'issue'), false);
    assert.equal(window.document.querySelector('.certificate-private-document'), null);
  } finally { dom.window.close(); }
});

test('DOM certificado: display revogado preserva documento, termos revogados removem e bloqueiam print', async () => {
  const client = clientMock({
    setCertificateConsent: async (value) => ({ saved: true, certificateConsent: value, certificateIssueConsent: value }),
    setCertificateDisplayConsent: async (value) => ({ saved: true, certificateDisplayConsent: value }),
    getCourseCertificationStatus: async () => ({ eligible: true, finalAssessment: { submitted: true, complete: true, passed: true, score: 70 } }),
    issueCourseCertificate: async () => ({ issued: true, verificationCode: 'EU-2', issuedAt: '2026-12-29T00:00:00Z', printedName: 'Ana Silva', displayRevocationToken: null }),
  });
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    window.document.querySelector(`#certificate-name-${COURSE_ID}`).value = 'Ana Silva';
    window.document.querySelector(`#certificate-consent-${COURSE_ID}`).checked = true;
    window.document.querySelector('button').closest('div');
    const find = (pattern) => Array.from(window.document.querySelectorAll('button')).find((b) => pattern.test(b.textContent));
    find(/Salvar aceite de emissão/).click();
    await new Promise((r) => setTimeout(r, 10));
    find(/Solicitar emissão/).click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(window.document.querySelector('.certificate-private-document'));
    const display = window.document.querySelector(`#certificate-public-consent-${COURSE_ID}`);
    display.checked = true;
    find(/Salvar escolha de exibição pública/).click();
    await new Promise((r) => setTimeout(r, 10));
    display.checked = false;
    find(/Salvar escolha de exibição pública/).click();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(window.document.querySelector('.certificate-private-document'));
    find(/Revogar termos/).click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(window.document.querySelector('.certificate-private-document'), null);
    assert.equal(find(/Imprimir certificado privado/).disabled, true);
  } finally { dom.window.close(); }
});

test('DOM certificado: documento positivo contém modelo aprovado, aprendizagem, assinatura, validação e contribuição', async () => {
  const client = clientMock({
    setCertificateConsent: async (value) => ({ saved: true, certificateConsent: value, certificateIssueConsent: value }),
    setCertificateDisplayConsent: async (value) => ({ saved: true, certificateDisplayConsent: value }),
    getCourseCertificationStatus: async () => ({ eligible: true, finalAssessment: { submitted: true, complete: true, passed: true, score: 70 } }),
    issueCourseCertificate: async () => ({ issued: true, verificationCode: 'EU-MODELO-1', issuedAt: '2026-12-29T00:00:00Z', printedName: 'Ana Silva' }),
  });
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    window.document.querySelector(`#certificate-name-${COURSE_ID}`).value = 'Ana Silva';
    window.document.querySelector(`#certificate-consent-${COURSE_ID}`).checked = true;
    const find = (pattern) => Array.from(window.document.querySelectorAll('button')).find((b) => pattern.test(b.textContent));
    find(/Salvar aceite de emissão/).click(); await new Promise((r) => setTimeout(r, 10));
    find(/Solicitar emissão/).click(); await new Promise((r) => setTimeout(r, 20));
    const paper = window.document.querySelector('.certificate-private-document');
    assert.ok(paper, window.document.querySelector('.certificate-wrap')?.textContent || 'certificado não renderizado');
    assert.match(paper.textContent, /Certificado de Formação do Negócio/);
    assert.match(paper.textContent, /Frente: EU\+ Negócio/);
    assert.match(paper.textContent, /Resultados de aprendizagem por módulo/);
    assert.match(paper.textContent, /Bruno Vieira/);
    assert.match(paper.textContent, /Administrador · CRA-ES 28692 · registro em 22\/09\/2020/);
    assert.match(paper.textContent, /Registro de conclusão das atividades de aprendizagem; não é diploma oficial\./);
    assert.match(paper.textContent, /Certificado emitido nos termos do art\. 42 da Lei nº 9\.394\/1996 \(LDB\)/);
    assert.equal(paper.textContent.includes('Módulos concluídos'), false);
    assert.equal(paper.querySelector('a.certificate-validation-link').href, 'https://trilhas.eumaisempresa.com.br/negocio/validar-certificado.html?serial=EU-MODELO-1');
    assert.match(window.document.querySelector('.contribution-panel').textContent, /Compartilhar esta trilha/);
  } finally { dom.window.close(); }
});

test('DOM gate negativo: curso sem dados aprovados não consulta status nem chama emissão', async () => {
  const client = clientMock({
    getCourseCertificationStatus: async (...args) => { client.calls.push(['status', ...args]); return { eligible: true, finalAssessment: { submitted: true, complete: true, passed: true, score: 70 } }; },
    issueCourseCertificate: async (...args) => { client.calls.push(['issue', ...args]); return { issued: true, verificationCode: 'NUNCA', issuedAt: '2026-12-29T00:00:00Z', printedName: 'Ana Silva' }; },
  });
  const dom = await domWithClient(client, true, { title: '' });
  try {
    const { window } = dom;
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    window.document.querySelector(`#certificate-name-${COURSE_ID}`).value = 'Ana Silva';
    window.document.querySelector(`#certificate-consent-${COURSE_ID}`).checked = true;
    const find = (pattern) => Array.from(window.document.querySelectorAll('button')).find((b) => pattern.test(b.textContent));
    find(/Salvar aceite de emissão/).click(); await new Promise((r) => setTimeout(r, 10));
    const issue = find(/Solicitar emissão/);
    assert.equal(issue.disabled, true);
    issue.click(); await new Promise((r) => setTimeout(r, 20));
    assert.equal(client.calls.some((call) => call[0] === 'status' || call[0] === 'issue'), false);
    assert.equal(window.document.querySelector('.certificate-private-document'), null);
  } finally { dom.window.close(); }
});

test('DOM certificado: solicitar emissão começa desabilitado com nome vazio e aceite desmarcado', async () => {
  const client = clientMock({
    setCertificateConsent: async (value) => ({ saved: true, certificateConsent: value, certificateIssueConsent: value }),
    setCertificateDisplayConsent: async (value) => ({ saved: true, certificateDisplayConsent: value }),
    getCourseCertificationStatus: async () => ({ eligible: true, finalAssessment: { submitted: true, complete: true, passed: true, score: 70 } }),
    issueCourseCertificate: async () => ({ issued: true, verificationCode: 'EU-3', issuedAt: '2026-12-29T00:00:00Z', printedName: 'Ana Silva' }),
  });
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    const find = (pattern) => Array.from(window.document.querySelectorAll('button')).find((b) => pattern.test(b.textContent));
    const show = find(/Solicitar emissão/);
    assert.equal(show.disabled, true);
    const input = window.document.querySelector(`#certificate-name-${COURSE_ID}`);
    const consent = window.document.querySelector(`#certificate-consent-${COURSE_ID}`);
    input.value = 'Ana Silva';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(show.disabled, true);
    consent.checked = true;
    consent.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(show.disabled, true, 'aceite visual não substitui persistência confirmada');
  } finally { dom.window.close(); }
});

test('DOM certificado: emissão permanece desabilitada enquanto aceite e consulta estão pendentes', async () => {
  let resolveConsent;
  let resolveStatus;
  const client = clientMock({
    setCertificateConsent: async () => new Promise((resolve) => { resolveConsent = resolve; }),
    setCertificateDisplayConsent: async (value) => ({ saved: true, certificateDisplayConsent: value }),
    getCourseCertificationStatus: async () => new Promise((resolve) => { resolveStatus = resolve; }),
    issueCourseCertificate: async () => ({ issued: true, verificationCode: 'EU-4', issuedAt: '2026-12-29T00:00:00Z', printedName: 'Ana Silva' }),
  });
  const dom = await domWithClient(client, true);
  try {
    const { window } = dom;
    window.location.hash = `#certificado/${COURSE_ID}`;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));
    const find = (pattern) => Array.from(window.document.querySelectorAll('button')).find((b) => pattern.test(b.textContent));
    const input = window.document.querySelector(`#certificate-name-${COURSE_ID}`);
    const consent = window.document.querySelector(`#certificate-consent-${COURSE_ID}`);
    const show = find(/Solicitar emissão/);
    input.value = 'Ana Silva';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    consent.checked = true;
    consent.dispatchEvent(new window.Event('change', { bubbles: true }));
    find(/Salvar aceite de emissão/).click();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(show.disabled, true);
    resolveConsent({ saved: true, certificateConsent: true, certificateIssueConsent: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(show.disabled, false);
    show.click();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(show.disabled, true);
    resolveStatus({ eligible: true, finalAssessment: { submitted: true, complete: true, passed: true, score: 70 } });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(show.disabled, true, 'emissão concluída não pode ser reenviada');
  } finally { dom.window.close(); }
});
