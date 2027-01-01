const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const PROGRESS_SOURCE = fs.readFileSync(path.join(ROOT, 'progress.js'), 'utf8');
const APP_SOURCE = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const COURSE_ID = 'curso-01';
const TEXT = 'TESTE entrega sintética preenchida para validar o fluxo local da mini-prova e preservar evidência sem dados reais.'.repeat(3);
const JUSTIFICATION = 'TESTE justificativa sintética: critérios e evidências foram registrados somente para esta regressão local.'.repeat(2);

function localFetch(input) {
  const url = new URL(String(input), 'http://local.test/negocio/');
  if (url.origin !== 'http://local.test' || !url.pathname.startsWith('/negocio/data/')) {
    return Promise.reject(new Error(`REDE BLOQUEADA no teste: ${url.href}`));
  }
  const file = path.join(ROOT, url.pathname.replace('/negocio/', ''));
  if (!file.startsWith(path.join(ROOT, 'data')) || !fs.existsSync(file)) {
    return Promise.resolve({ ok: false, json: async () => ({}) });
  }
  return Promise.resolve({ ok: true, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) });
}

async function makeDom(client = null) {
  const dom = new JSDOM('<!doctype html><main id="app" tabindex="-1"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button>', {
    url: 'http://local.test/negocio/#prova/curso-01',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  window.fetch = localFetch;
  if (client) window.EUPlusV23Client = client;
  window.confirm = () => false;
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLAnchorElement.prototype.click = () => {};
  vm.runInContext(PROGRESS_SOURCE, dom.getInternalVMContext(), { filename: 'progress.js' });
  vm.runInContext(APP_SOURCE, dom.getInternalVMContext(), { filename: 'app.js' });
  for (let i = 0; i < 100 && !window.document.querySelector('select[id^="assessment-score-"]'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(window.document.querySelector('select[id^="assessment-score-"]'), 'currículo local carregado');
  const bridgeCourse = window.EUPlusFrontStagingBridge.getCourses().find((course) => course.course_id === COURSE_ID);
  assert.deepEqual(bridgeCourse.final_assessment.rubric, [
    'Evidências e distinções: registra fatos com fonte ou data, separa hipóteses de conclusões e explicita lacunas, limitações e perguntas pendentes.',
    'Integração diagnóstica: conecta fluxo, interfaces, indicadores, escutas e dependências a uma hipótese de gargalo plausível, indicando um teste de confirmação de baixo risco.',
    'Decisão aplicável: apresenta backlog ordenado por impacto, esforço, risco e evidência, com responsável, próximo passo e revisão definidos para a continuidade da operação.',
  ]);
  assert.equal(bridgeCourse.final_assessment.rubric.some((criterion) => criterion === true), false);
  return dom;
}

function validState(assessment = {}) {
  return { modules: {}, books: {}, assessments: { [COURSE_ID]: assessment }, certificates: {}, profile: {}, journey: {} };
}

function fillAssessment(window, scores) {
  const text = window.document.querySelector(`#assessment-${COURSE_ID}`);
  const justification = window.document.querySelector(`#assessment-justification-${COURSE_ID}`);
  text.value = TEXT;
  text.dispatchEvent(new window.Event('input', { bubbles: true }));
  justification.value = JUSTIFICATION;
  justification.dispatchEvent(new window.Event('input', { bubbles: true }));
  scores.forEach((score, index) => {
    const select = window.document.querySelector(`#assessment-score-${COURSE_ID}-${index}`);
    select.value = String(score);
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  window.document.querySelector('button.button-primary').click();
}

function assessmentStatus(window) {
  return window.document.querySelector('.assessment-card > p.status-line').textContent;
}

test('DOM sem sessão: mini-prova local vazia permanece sem aprovação', async () => {
  const dom = await makeDom();
  try {
    const { window } = dom;
    const finish = window.document.querySelector('button.button-primary');
    assert.equal(finish.textContent, 'Concluir mini-prova de estudo');
    assert.equal(finish.disabled, true);
    assert.equal(window.document.querySelector(`#assessment-${COURSE_ID}`).disabled, false);
    assert.equal(window.document.querySelector(`#assessment-justification-${COURSE_ID}`).disabled, false);
    assert.equal(window.EUPlusFrontStagingBridge.getLearningState().assessments[COURSE_ID], undefined);
  } finally { dom.window.close(); }
});

test('DOM sem sessão: mini-prova local com nota máxima é registrada como estudo, não como conclusão oficial', async () => {
  const dom = await makeDom();
  try {
    const { window } = dom;
    fillAssessment(window, [10, 10, 10]);
    const state = window.EUPlusFrontStagingBridge.getLearningState();
    const saved = state.assessments[COURSE_ID];
    const course = window.EUPlusFrontStagingBridge.getCourses().find((item) => item.course_id === COURSE_ID);
    assert.equal(saved.completed, false);
    assert.equal(saved.studyCompleted, true);
    assert.equal(saved.remoteValidated, false);
    assert.deepEqual(Array.from(saved.rubricScores), [10, 10, 10]);
    assert.equal(window.EUPlusProgress.courseProgress(course, state).complete, false);
  } finally { dom.window.close(); }
});

test('DOM sem sessão: registro legado é preservado sem inventar nota ou elegibilidade', async () => {
  const dom = await makeDom();
  try {
    const { window } = dom;
    window.EUPlusFrontStagingBridge.replaceLearningState(validState({
      text: TEXT,
      justification: JUSTIFICATION,
      rubric: { '0': true, '1': true, '2': true },
      completed: true,
    }), () => true);
    const status = assessmentStatus(window);
    assert.match(status, /entrar na conta|sessão autenticada/i);
    assert.doesNotMatch(status, /100%/);
    assert.equal(window.document.querySelectorAll('select option[selected]').length, 0);
    const state = window.EUPlusFrontStagingBridge.getLearningState();
    assert.equal(Object.hasOwn(state.assessments[COURSE_ID], 'rubricScores'), false);
    assert.equal(Object.hasOwn(state.assessments[COURSE_ID], 'scorePercent'), false);
    assert.deepEqual(JSON.parse(JSON.stringify(state.assessments[COURSE_ID].rubric)), { '0': true, '1': true, '2': true });
  } finally {
    dom.window.close();
  }
});

test('DOM com tentativa iniciada mantém envio bloqueado até todos os campos válidos e aceita reprovação', async () => {
  const calls = [];
  const client = {
    getSessionToken: () => 'session-valid',
    getFinalAssessment: async () => ({
      available: true,
      title: 'Prova oficial',
      challenge: 'Desafio oficial',
      deliverable: 'Entrega oficial',
      rubric: ['Critério A', 'Critério B', 'Critério C'],
      minTextChars: 150,
      minJustificationChars: 80,
      mode: 'numeric',
    }),
    startFinalAssessment: async () => ({ started: true, attemptToken: 'a'.repeat(64), expiresAt: '2099-01-01T00:00:00.000Z' }),
    submitFinalAssessment: async (...args) => {
      calls.push(args);
      return { submitted: true, score: 0, passed: false, feedback: ['Reprovada'] };
    },
  };
  const dom = await makeDom(client);
  try {
    const { window } = dom;
    const start = [...window.document.querySelectorAll('button')].find((button) => button.textContent === 'Iniciar avaliação oficial');
    assert.ok(start, 'botão de início presente');
    start.click();
    for (let i = 0; i < 100 && window.document.body.contains(start); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const finish = [...window.document.querySelectorAll('button')].find((button) => button.textContent === 'Enviar avaliação oficial');
    assert.ok(finish, 'botão de envio presente após iniciar');
    assert.equal(finish.disabled, true, 'envio permanece desabilitado vazio');

    const text = window.document.querySelector(`#assessment-${COURSE_ID}`);
    const justification = window.document.querySelector(`#assessment-justification-${COURSE_ID}`);
    const scores = [...window.document.querySelectorAll(`select[id^="assessment-score-${COURSE_ID}-"]`)];
    text.value = 'e'.repeat(149); text.dispatchEvent(new window.Event('input', { bubbles: true }));
    justification.value = 'j'.repeat(80); justification.dispatchEvent(new window.Event('input', { bubbles: true }));
    scores.forEach((select) => { select.value = '0'; select.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.equal(finish.disabled, true, 'entrega abaixo de 150 mantém envio bloqueado');

    text.value = 'e'.repeat(150); text.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(finish.disabled, false, 'mínimos preenchidos habilitam envio mesmo com notas zero');
    text.value = 'curta'; text.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(finish.disabled, true, 'edição posterior inválida desabilita novamente');
    text.value = 'e'.repeat(150); text.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(finish.disabled, false);
    finish.click();
    assert.equal(calls.length, 1, 'envio ocorre somente depois da validação DOM');
    assert.deepEqual(Array.from(calls[0][2].rubricScores), [0, 0, 0], 'notas baixas são enviadas sem exigir aprovação');
    assert.equal(calls[0][2].text.length, 150);
    assert.equal(calls[0][2].justification.length, 80);
  } finally { dom.window.close(); }
});
