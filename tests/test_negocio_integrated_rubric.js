const assert = require('node:assert/strict');
const test = require('node:test');
const progress = require('../integrada/euplus-course-progress.js');

const COURSE = {
  course_id: 'curso-negocio',
  modules: [],
  final_assessment: { rubric: [{ label: 'clareza' }, { label: 'aplicação' }, { label: 'consistência' }] }
};
const TEXT = 'x'.repeat(progress.ASSESSMENT_MIN_CHARS);
const JUSTIFICATION = 'y'.repeat(progress.ASSESSMENT_JUSTIFICATION_MIN_CHARS);

function state(assessment) {
  return { assessments: { [COURSE.course_id]: { completed: true, text: TEXT, justification: JUSTIFICATION, ...assessment } } };
}

test('Negócio reconhece somente três notas válidas com soma mínima de 21', () => {
  const at20 = progress.courseProgress(COURSE, state({ rubricScores: [10, 10, 0] }), 'negocio');
  const at21 = progress.courseProgress(COURSE, state({ rubricScores: [10, 10, 1] }), 'negocio');
  assert.equal(at20.assessment, false);
  assert.equal(at21.assessment, true);
  assert.equal(progress.deriveCourseMarkers(COURSE, state({ rubricScores: [10, 10, 0] }), 'negocio').avaliacoes['mini-prova'], undefined);
  assert.deepEqual(progress.deriveCourseMarkers(COURSE, state({ rubricScores: [10, 10, 1] }), 'negocio').avaliacoes, { 'mini-prova': { concluida: true } });
});

test('Negócio rejeita nota inválida e rubrica booleana legada', () => {
  for (const rubricScores of [[10, 10, 11], [10, 10], [10, 10, 1.5]]) {
    assert.equal(progress.courseProgress(COURSE, state({ rubricScores }), 'negocio').assessment, false);
  }
  const legacy = state({ rubric: { '0': true, '1': true, '2': true } });
  assert.equal(progress.courseProgress(COURSE, legacy, 'negocio').assessment, false);
  assert.deepEqual(progress.deriveCourseMarkers(COURSE, legacy, 'negocio').avaliacoes, {});
});

test('outras frentes preservam a rubrica booleana existente', () => {
  const legacy = state({ rubric: { '0': true, '1': true, '2': true } });
  assert.equal(progress.courseProgress(COURSE, legacy, 'empreender').assessment, true);
  assert.deepEqual(progress.deriveCourseMarkers(COURSE, legacy, 'empreender').avaliacoes, { 'mini-prova': { concluida: true } });
});
