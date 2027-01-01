(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EUPlusProgress = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BOOK_MIN_CHARS = 80;
  const ASSESSMENT_MIN_CHARS = 150;
  const ASSESSMENT_JUSTIFICATION_MIN_CHARS = 80;
  const RUBRIC_SCORE_MIN = 0;
  const RUBRIC_SCORE_MAX = 10;
  const RUBRIC_PASS_SCORE_PERCENT = 70;
  const RUBRIC_CRITERION_COUNT = 3;

  function hasMinimumText(value, minimum) {
    return typeof value === 'string' && value.trim().length >= minimum;
  }

  function calculateRubricScore(scores, criterionCount = RUBRIC_CRITERION_COUNT) {
    if (!Array.isArray(scores) || scores.length !== criterionCount
      || scores.some((score) => typeof score !== 'number' || !Number.isSafeInteger(score) || score < RUBRIC_SCORE_MIN || score > RUBRIC_SCORE_MAX)) return null;
    const rawScore = scores.reduce((total, score) => total + score, 0);
    const maxScore = scores.length * RUBRIC_SCORE_MAX;
    const scorePercent = Math.round(rawScore * 100 / maxScore);
    return {
      rubricScores: scores.slice(),
      rawScore,
      maxScore,
      scorePercent,
      passScore: RUBRIC_PASS_SCORE_PERCENT,
      passed: rawScore * 100 >= RUBRIC_PASS_SCORE_PERCENT * maxScore,
    };
  }

  function assessmentRubricResult(savedAssessment, criterionCount) {
    if (Array.isArray(savedAssessment.rubricScores)) return calculateRubricScore(savedAssessment.rubricScores, criterionCount);
    // Preserva o registro legado sem presumir pontuação ou elegibilidade atual.
    const legacyMarks = savedAssessment.rubric;
    if (criterionCount > 0 && legacyMarks && Array.from({ length: criterionCount }, (_, index) => legacyMarks[String(index)]).every((mark) => mark === true)) {
      return { legacy: true, passed: false, numeric: false };
    }
    return null;
  }

  function shuffleOptionOrder(length, random = Math.random) {
    const order = Array.from({ length: Math.max(0, Number(length) || 0) }, (_, index) => index);
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
    }
    return order;
  }

  function isValidOptionOrder(order, length) {
    return Array.isArray(order) && order.length === length && new Set(order).size === length
      && order.every((item) => Number.isInteger(item) && item >= 0 && item < length);
  }

  function shuffleQuizOptions(options, random = Math.random) {
    return shuffleOptionOrder(Array.isArray(options) ? options.length : 0, random)
      .map((originalIndex) => ({ text: options[originalIndex], originalIndex }));
  }

  function courseProgress(course, state = {}) {
    const modules = Array.isArray(course.modules) ? course.modules : [];
    const courseId = course.course_id;
    const passedModules = modules.filter((module) => state.modules?.[courseId]?.[String(module.number)]?.passed === true).length;
    const savedBookAnswers = state.books?.[courseId];
    const bookAnswers = savedBookAnswers && typeof savedBookAnswers === 'object' ? savedBookAnswers : {};
    const completedBooks = modules.filter((module) => hasMinimumText(bookAnswers[String(module.number)], BOOK_MIN_CHARS)).length;
    const savedAssessment = state.assessments?.[courseId] || {};
    const criteria = Array.isArray(course.final_assessment?.rubric) ? course.final_assessment.rubric : [];
    const rubricResult = assessmentRubricResult(savedAssessment, criteria.length);
    const officialScore = savedAssessment.officialScore;
    const assessment = savedAssessment.remoteValidated === true
      && savedAssessment.officialSubmitted === true
      && savedAssessment.officialPassed === true
      && savedAssessment.completed === true
      && typeof officialScore === 'number' && Number.isFinite(officialScore)
      && officialScore >= RUBRIC_PASS_SCORE_PERCENT && officialScore <= 100;
    return {
      modules: passedModules,
      books: completedBooks,
      total: modules.length,
      assessment,
      assessmentScore: rubricResult,
      // Cursos são abertos: quizzes e Books acompanham o estudo, mas não
      // bloqueiam o certificado. A única exigência acadêmica é a avaliação
      // final aprovada com pelo menos 70%.
      complete: modules.length > 0 && assessment,
    };
  }

  return {
    BOOK_MIN_CHARS,
    ASSESSMENT_MIN_CHARS,
    ASSESSMENT_JUSTIFICATION_MIN_CHARS,
    RUBRIC_SCORE_MIN,
    RUBRIC_SCORE_MAX,
    RUBRIC_PASS_SCORE_PERCENT,
    RUBRIC_CRITERION_COUNT,
    MIN_BOOK_CHARS: BOOK_MIN_CHARS,
    MIN_ASSESSMENT_CHARS: ASSESSMENT_MIN_CHARS,
    hasMinimumText,
    calculateRubricScore,
    shuffleOptionOrder,
    isValidOptionOrder,
    shuffleQuizOptions,
    courseProgress,
  };
});
