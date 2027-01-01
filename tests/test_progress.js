const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BOOK_MIN_CHARS,
  ASSESSMENT_MIN_CHARS,
  ASSESSMENT_JUSTIFICATION_MIN_CHARS,
  calculateRubricScore,
  shuffleOptionOrder,
  shuffleQuizOptions,
  isValidOptionOrder,
  courseProgress,
} = require('../progress.js');

const course = {
  course_id: 'curso-01',
  modules: Array.from({ length: 7 }, (_, index) => ({ number: index + 1 })),
  final_assessment: { rubric: ['Critério 1', 'Critério 2', 'Critério 3'] },
};

function fullState() {
  return {
    modules: { 'curso-01': Object.fromEntries(Array.from({ length: 7 }, (_, index) => [String(index + 1), { passed: true }])) },
    books: { 'curso-01': Object.fromEntries(Array.from({ length: 7 }, (_, index) => [String(index + 1), 'x'.repeat(BOOK_MIN_CHARS)])) },
    assessments: { 'curso-01': {
      text: 'x'.repeat(ASSESSMENT_MIN_CHARS),
      justification: 'x'.repeat(ASSESSMENT_JUSTIFICATION_MIN_CHARS),
      rubricScores: [10, 10, 10],
      completed: true,
      remoteValidated: true,
      officialSubmitted: true,
      officialPassed: true,
      officialScore: 100,
    } },
  };
}

function studyOnlyState(scores = [10, 10, 10]) {
  const state = fullState();
  state.assessments['curso-01'] = {
    text: 'x'.repeat(ASSESSMENT_MIN_CHARS),
    justification: 'x'.repeat(ASSESSMENT_JUSTIFICATION_MIN_CHARS),
    rubricScores: scores,
    completed: true,
    studyCompleted: true,
  };
  return state;
}

test('certificado é elegível com avaliação final aprovada, mesmo antes dos itens opcionais', () => {
  const state = fullState();
  state.modules['curso-01'] = {};
  state.books['curso-01'] = {};
  const result = courseProgress(course, state);
  assert.equal(result.modules, 0);
  assert.equal(result.books, 0);
  assert.equal(result.assessment, true);
  assert.equal(result.complete, true);
  assert.equal(result.assessmentScore.scorePercent, 100);
});

test('resposta do Book abaixo do mínimo não impede conclusão e preserva o texto', () => {
  const state = fullState();
  state.books['curso-01']['4'] = 'x'.repeat(BOOK_MIN_CHARS - 1);
  const result = courseProgress(course, state);
  assert.equal(result.books, 6);
  assert.equal(result.complete, true);
  assert.equal(state.books['curso-01']['4'].length, BOOK_MIN_CHARS - 1);
});

test('entrega local abaixo do mínimo não cria nem revoga conclusão oficial', () => {
  const state = studyOnlyState();
  state.assessments['curso-01'].text = 'x'.repeat(ASSESSMENT_MIN_CHARS - 1);
  assert.equal(courseProgress(course, state).assessment, false);
  assert.equal(courseProgress(course, state).complete, false);
});

test('justificativa local abaixo do mínimo não cria elegibilidade oficial', () => {
  const state = studyOnlyState();
  state.assessments['curso-01'].justification = 'x'.repeat(ASSESSMENT_JUSTIFICATION_MIN_CHARS - 1);
  assert.equal(courseProgress(course, state).assessment, false);
  assert.equal(courseProgress(course, state).complete, false);
});

test('entrega e rubrica locais completas não substituem a confirmação oficial', () => {
  const state = studyOnlyState();
  assert.equal(state.assessments['curso-01'].justification.length, ASSESSMENT_JUSTIFICATION_MIN_CHARS);
  assert.equal(courseProgress(course, state).assessment, false);
  assert.equal(courseProgress(course, state).complete, false);
});

test('um teste pendente não impede a conclusão', () => {
  const state = fullState();
  state.modules['curso-01']['7'].passed = false;
  assert.equal(courseProgress(course, state).complete, true);
});

test('nota local abaixo de 70% não comprova prova oficial', () => {
  const state = studyOnlyState([7, 7, 6]);
  assert.equal(courseProgress(course, state).assessment, false);
  assert.equal(courseProgress(course, state).assessmentScore.scorePercent, 67);
  assert.equal(courseProgress(course, state).complete, false);
});

test('nota oficial abaixo de 70% reprova mesmo com rubrica local máxima', () => {
  const state = fullState();
  Object.assign(state.assessments['curso-01'], { officialScore: 69, officialPassed: false, completed: false, rubricScores: [10, 10, 10] });
  const result = courseProgress(course, state);
  assert.equal(result.assessmentScore.scorePercent, 100);
  assert.equal(result.assessment, false);
  assert.equal(result.complete, false);
});

test('nota oficial exatamente 70% permite conclusão sem requisitos opcionais', () => {
  const state = fullState();
  state.modules['curso-01'] = {};
  state.books['curso-01'] = {};
  Object.assign(state.assessments['curso-01'], { officialScore: 70, officialPassed: true, completed: true });
  assert.equal(courseProgress(course, state).complete, true);
});

test('pontuação parcial aprova a partir de 70% sem exigir nota máxima em cada critério', () => {
  const result = calculateRubricScore([8, 7, 7]);
  assert.equal(result.rawScore, 22);
  assert.equal(result.maxScore, 30);
  assert.equal(result.scorePercent, 73);
  assert.equal(result.passed, true);
});

test('exatamente 70% aprova: 21 de 30 pontos', () => {
  const result = calculateRubricScore([7, 7, 7]);
  assert.equal(result.rawScore, 21);
  assert.equal(result.scorePercent, 70);
  assert.equal(result.passed, true);
});

test('20 de 30 pontos fica abaixo de 70% e reprova', () => {
  const result = calculateRubricScore([6, 7, 7]);
  assert.equal(result.rawScore, 20);
  assert.equal(result.scorePercent, 67);
  assert.equal(result.passed, false);
});

test('validação rejeita nota ausente, texto, fracionária e fora do intervalo', () => {
  assert.equal(calculateRubricScore([7, 7]), null);
  assert.equal(calculateRubricScore([7, '7', 7]), null);
  assert.equal(calculateRubricScore([7, 7.5, 7]), null);
  assert.equal(calculateRubricScore([-1, 10, 10]), null);
  assert.equal(calculateRubricScore([11, 10, 10]), null);
});

test('registro legado é preservado, mas não comprova elegibilidade por nota', () => {
  const state = fullState();
  state.assessments['curso-01'] = {
    text: 'x'.repeat(ASSESSMENT_MIN_CHARS),
    justification: 'x'.repeat(ASSESSMENT_JUSTIFICATION_MIN_CHARS),
    completed: true,
    rubric: { '0': true, '1': true, '2': true },
  };
  const result = courseProgress(course, state);
  assert.equal(result.assessment, false);
  assert.equal(result.complete, false);
  assert.deepEqual(result.assessmentScore, { legacy: true, passed: false, numeric: false });
  assert.deepEqual(state.assessments['curso-01'].rubric, { '0': true, '1': true, '2': true });
  assert.equal(Object.hasOwn(state.assessments['curso-01'], 'rubricScores'), false);
});

test('dados antigos são preservados, mas não contam sem evidência mínima', () => {
  const state = fullState();
  state.assessments['curso-01'] = { completed: true, text: 'rascunho antigo' };
  assert.equal(courseProgress(course, state).assessment, false);
  assert.equal(state.assessments['curso-01'].text, 'rascunho antigo');
});

test('embaralhamento produz uma permutação válida', () => {
  const order = shuffleOptionOrder(4, () => 0);
  assert.deepEqual(order, [1, 2, 3, 0]);
  assert.equal(isValidOptionOrder(order, 4), true);
  assert.equal(isValidOptionOrder([0, 0, 2, 3], 4), false);
});

test('embaralhamento mantém cada alternativa associada ao seu índice original', () => {
  const original = ['A', 'B', 'C', 'D'];
  const shuffled = shuffleQuizOptions(original, () => 0);
  assert.deepEqual(shuffled, [
    { text: 'B', originalIndex: 1 },
    { text: 'C', originalIndex: 2 },
    { text: 'D', originalIndex: 3 },
    { text: 'A', originalIndex: 0 },
  ]);
});

test('extremos válidos 0/30 reprova e 30/30 aprova sem arredondamento indevido', () => {
  const zero = calculateRubricScore([0, 0, 0]);
  assert.deepEqual(zero, {
    rubricScores: [0, 0, 0], rawScore: 0, maxScore: 30,
    scorePercent: 0, passScore: 70, passed: false,
  });
  const maximum = calculateRubricScore([10, 10, 10]);
  assert.equal(maximum.rawScore, 30);
  assert.equal(maximum.scorePercent, 100);
  assert.equal(maximum.passed, true);
});

test('notas inválidas não são aceitas nem alteram o estado salvo', () => {
  const state = fullState();
  const before = JSON.stringify(state);
  for (const scores of [[7, 7], [7, 7, 7, 7], [7, '7', 7], [7, 7.5, 7], [-1, 7, 7], [11, 7, 7], [7, null, 7], [true, 7, 7], [NaN, 7, 7]]) {
    assert.equal(calculateRubricScore(scores), null, `rejeita ${JSON.stringify(scores)}`);
  }
  assert.equal(JSON.stringify(state), before);
});

test('pontuação nova não apaga campos de progresso existentes', () => {
  const state = fullState();
  state.books['curso-01']['1'] = 'TESTE rascunho preservado';
  state.journey = { 'curso-01': 'TESTE próximo passo' };
  const result = courseProgress(course, state);
  assert.equal(result.assessment, true);
  assert.equal(state.books['curso-01']['1'], 'TESTE rascunho preservado');
  assert.equal(state.journey['curso-01'], 'TESTE próximo passo');
});
