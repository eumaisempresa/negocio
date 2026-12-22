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

async function makeDom() {
  const dom = new JSDOM('<!doctype html><main id="app" tabindex="-1"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button>', {
    url: 'http://local.test/negocio/#prova/curso-01',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  window.fetch = localFetch;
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

test('DOM local: campos vazios bloqueiam, 20/30 reprova e 21/30 aprova sem rede', async () => {
  const dom = await makeDom();
  try {
    const { window } = dom;
    const finish = window.document.querySelector('button.button-primary');
    finish.click();
    assert.match(assessmentStatus(window), /Escreva uma entrega/);

    fillAssessment(window, [6, 7, 7]);
    assert.match(assessmentStatus(window), /20%|67%|abaixo do mínimo/);
    assert.equal(window.EUPlusFrontStagingBridge.getLearningState().assessments[COURSE_ID].completed, false);
    assert.deepEqual(Array.from(window.EUPlusFrontStagingBridge.getLearningState().assessments[COURSE_ID].rubricScores), [6, 7, 7]);

    fillAssessment(window, [7, 7, 7]);
    const state = window.EUPlusFrontStagingBridge.getLearningState();
    assert.equal(state.assessments[COURSE_ID].completed, true);
    assert.equal(state.assessments[COURSE_ID].rawScore, 21);
    assert.equal(state.assessments[COURSE_ID].scorePercent, 70);
    assert.match(assessmentStatus(window), /Mini-prova aprovada com 70%/);
  } finally {
    dom.window.close();
  }
});

test('DOM local: registro legado é preservado sem inventar nota ou elegibilidade', async () => {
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
    assert.match(status, /registro anterior foi preservado/);
    assert.match(status, /não tinha nota numérica/);
    assert.match(status, /elegibilidade atual/);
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
