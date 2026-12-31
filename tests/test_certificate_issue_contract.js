const assert = require('node:assert/strict');
const test = require('node:test');
const { createClient } = require('../integrada/euplus-course-client.js');

function bridgeClient(calls, options = {}) {
  const listeners = new Set();
  const bridgeLeaf = { length: 0, frames: [] };
  const bridgeWindow = { length: 1, frames: [bridgeLeaf] };
  const hostWindow = {
    location: { href: 'https://local.test/negocio/' },
    addEventListener(type, fn) { if (type === 'message') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'message') listeners.delete(fn); },
    emit(data) { listeners.forEach((fn) => fn({ data, origin: 'https://bridge.test', source: bridgeLeaf })); },
  };
  const document = {
    createElement() {
      return { contentWindow: bridgeWindow, setAttribute() {}, style: {}, parentNode: null,
        set src(value) { this._src = value; } };
    },
    body: { appendChild(frame) {
      frame.parentNode = this;
      bridgeLeaf.postMessage = (message, origin) => {
        calls.push({ message, origin });
        const result = options.results && options.results[message.action] !== undefined
          ? options.results[message.action] : { ok: true };
        hostWindow.emit({ channel: 'euplus-course-v1', type: 'response', requestId: message.requestId,
          ok: true, result });
      };
      queueMicrotask(() => hostWindow.emit({ channel: 'euplus-course-v1', type: 'ready' }));
    }, removeChild() {} },
  };
  return createClient(Object.assign({ enabled: true, bridgeUrl: 'https://bridge.test/exec', bridgeOrigin: 'https://bridge.test', frontId: 'negocio', consent: true }, options, { window: hostWindow, document }));
}

function authenticatedClient(calls, options = {}) {
  const client = bridgeClient(calls, Object.assign({ certificateEnabled: true }, options));
  client.setSessionToken('session-registered', { registered: true, emailVerified: true });
  return client;
}

function last(calls, action) { return calls.filter((call) => call.message.action === action).at(-1).message; }

test('consentimentos V23 usam payload mínimo e preservam retorno do backend', async () => {
  const calls = [];
  const client = authenticatedClient(calls, { results: {
    mfSetCertificateConsent: { saved: true, certificateConsent: true, certificateIssueConsent: true },
    mfSetCertificateDisplayConsent: { saved: true, certificateDisplayConsent: true, revocationTokens: { display: 'private-token' } },
  } });
  assert.deepEqual(await client.setCertificateConsent(true), { saved: true, certificateConsent: true, certificateIssueConsent: true });
  assert.deepEqual(await client.setCertificateDisplayConsent(true), { saved: true, certificateDisplayConsent: true, revocationTokens: { display: 'private-token' } });
  assert.deepEqual(last(calls, 'mfSetCertificateConsent').payload, { sessionToken: 'session-registered', consent: true });
  assert.deepEqual(last(calls, 'mfSetCertificateDisplayConsent').payload, { sessionToken: 'session-registered', consent: true });
});

test('status e início da avaliação usam curso/frente reais e não inventam conteúdo', async () => {
  const calls = [];
  const client = authenticatedClient(calls, { results: {
    mfGetCourseCertificationStatus: { finalAssessment: { submitted: true, complete: true, passed: true, score: 70 }, eligible: true, certificateConsent: true },
    mfGetFinalAssessment: { available: true, mode: 'legacy_written', frontId: 'negocio', courseId: 'curso-07', title: 'Oficial', challenge: 'Desafio', deliverable: 'Entrega', rubric: ['backend-1', 'backend-2', 'backend-3'], minTextChars: 150, minJustificationChars: 80, passScore: 70 },
    mfStartFinalAssessment: { started: true, attemptToken: 'a'.repeat(64), mode: 'legacy_written', rubric: ['backend'] },
  } });
  const status = await client.getCourseCertificationStatus('curso-07');
  const assessment = await client.getFinalAssessment('curso-07');
  const started = await client.startFinalAssessment('curso-07');
  assert.equal(status.eligible, true);
  assert.equal(assessment.available, true);
  assert.equal(assessment.title, 'Oficial');
  assert.equal(started.attemptToken, 'a'.repeat(64));
  assert.deepEqual(last(calls, 'mfGetCourseCertificationStatus').payload, { sessionToken: 'session-registered', frontId: 'negocio', courseId: 'curso-07' });
  assert.deepEqual(last(calls, 'mfGetFinalAssessment').payload, { sessionToken: 'session-registered', frontId: 'negocio', courseId: 'curso-07' });
  assert.deepEqual(last(calls, 'mfStartFinalAssessment').payload, { sessionToken: 'session-registered', frontId: 'negocio', courseId: 'curso-07' });
});

test('envio da avaliação aceita somente campos whitelisted e attemptToken válido', async () => {
  const calls = [];
  const client = authenticatedClient(calls, { results: { mfSubmitFinalAssessment: { submitted: true, score: 70, passed: true } } });
  const result = await client.submitFinalAssessment('curso-07', 'b'.repeat(64), {
    text: 'e'.repeat(160), justification: 'j'.repeat(90), rubricScores: [7, 7, 7],
  });
  assert.equal(result.passed, true);
  assert.deepEqual(last(calls, 'mfSubmitFinalAssessment').payload, {
    sessionToken: 'session-registered', frontId: 'negocio', courseId: 'curso-07', attemptToken: 'b'.repeat(64),
    text: 'e'.repeat(160), justification: 'j'.repeat(90), rubricScores: [7, 7, 7],
  });
  await assert.rejects(client.submitFinalAssessment('curso-07', 'not-an-attempt', { text: 'x' }), /attemptToken inválido/);
  await assert.rejects(client.submitFinalAssessment('curso-07', 'c'.repeat(64), { inventedQuestions: [] }), /não permitido/);
  assert.equal(calls.filter((call) => call.message.action === 'mfSubmitFinalAssessment').length, 1);
});

test('emissão V23 exige flag, consentimento local e sessão, e não reenvia consentimento', async () => {
  const calls = [];
  const client = authenticatedClient(calls);
  await client.setCertificateConsent(true);
  await client.issueCourseCertificate('curso-07', 'Ana Silva', true);
  assert.deepEqual(last(calls, 'mfIssueCourseCertificate').payload, {
    sessionToken: 'session-registered', frontId: 'negocio', courseId: 'curso-07', printedName: 'Ana Silva',
  });
  const disabledCalls = [];
  const disabled = authenticatedClient(disabledCalls, { certificateEnabled: false });
  await assert.rejects(disabled.issueCourseCertificate('curso-07', 'Ana Silva', true), /desativado/);
  assert.equal(disabledCalls.length, 0);
});

test('consentimentos são persistíveis com flag desligada, mas emissão continua bloqueada', async () => {
  const calls = [];
  const client = authenticatedClient(calls, {
    certificateEnabled: false,
    results: {
      mfSetCertificateConsent: { saved: true, certificateConsent: true, certificateIssueConsent: true },
      mfSetCertificateDisplayConsent: { saved: true, certificateDisplayConsent: true },
    },
  });
  assert.deepEqual(await client.setCertificateConsent(true), {
    saved: true, certificateConsent: true, certificateIssueConsent: true,
  });
  assert.deepEqual(await client.setCertificateDisplayConsent(true), {
    saved: true, certificateDisplayConsent: true,
  });
  assert.deepEqual(last(calls, 'mfSetCertificateConsent').payload, {
    sessionToken: 'session-registered', consent: true,
  });
  assert.deepEqual(last(calls, 'mfSetCertificateDisplayConsent').payload, {
    sessionToken: 'session-registered', consent: true,
  });
  await assert.rejects(client.issueCourseCertificate('curso-07', 'Ana Silva', true), /desativado/);
  assert.equal(calls.filter((call) => call.message.action === 'mfIssueCourseCertificate').length, 0);
});

test('todos os métodos autenticados recusam ausência de token sem RPC', async () => {
  const calls = [];
  const client = bridgeClient(calls, { certificateEnabled: true });
  assert.throws(() => client.setCertificateConsent(true), /Sessão autenticada/);
  assert.throws(() => client.setCertificateDisplayConsent(false), /Sessão autenticada/);
  assert.throws(() => client.getCourseCertificationStatus('curso-01'), /Sessão autenticada/);
  assert.throws(() => client.startFinalAssessment('curso-01'), /Sessão autenticada/);
  await assert.rejects(client.issueCourseCertificate('curso-01', 'Ana Silva', true), /sessão autenticada/i);
  assert.equal(calls.length, 0);
});
