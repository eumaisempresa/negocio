const assert = require('node:assert/strict');
const test = require('node:test');
const { createClient } = require('../integrada/euplus-course-client.js');

function bridgeClient(calls, options = {}) {
  const listeners = new Set();
  const bridgeLeaf = { length: 0, frames: [] };
  const bridgeWindow = { length: 1, frames: [bridgeLeaf] };
  const hostWindow = {
    location: { href: 'http://local.test/negocio/' },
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
        hostWindow.emit({ channel: 'euplus-course-v1', type: 'response', requestId: message.requestId,
          ok: true, result: { issued: true, serial: 'EU-TEST' } });
      };
      queueMicrotask(() => hostWindow.emit({ channel: 'euplus-course-v1', type: 'ready' }));
    }, removeChild() {} },
  };
  return createClient(Object.assign({ enabled: true, bridgeUrl: 'https://bridge.test/exec', bridgeOrigin: 'https://bridge.test', frontId: 'negocio', window: hostWindow, document }, options));
}

function authenticatedClient(calls, options = {}) {
  const client = bridgeClient(calls, Object.assign({ certificateEnabled: true, knownCourses: ['curso-01'], consent: true }, options));
  client.setSessionToken('session-registered', { registered: true, emailVerified: true });
  return client;
}

test('configuração falsa rejeita localmente e não chama RPC', async () => {
  const calls = [];
  const client = authenticatedClient(calls, { certificateEnabled: false });
  await assert.rejects(client.issueCourseCertificate('curso-01', 'Ana Silva', true), /desativado/);
  assert.equal(calls.length, 0);
});

test('emissão exige consentimento explícito antes de qualquer RPC', async () => {
  const calls = [];
  const client = authenticatedClient(calls);
  await assert.rejects(client.issueCourseCertificate('curso-01', 'Ana Silva', false), /Consentimento explícito/);
  assert.equal(calls.length, 0);
});

test('backend habilitado recebe emissão autenticada sem progresso, Books, quizzes ou score', async () => {
  const calls = [];
  const client = authenticatedClient(calls);
  await client.issueCourseCertificate('curso-01', 'Ana Silva', true, {
    modules: { '1': { passed: true } }, books: { '1': { text: 'não deve ser enviado' } },
    assessments: { 'mini-prova': { score: 100 } }, score: 100,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].message.action, 'mfIssueCourseCertificate');
  assert.deepEqual(Object.keys(calls[0].message.payload).sort(), ['certificateConsent', 'courseId', 'frontId', 'printedName', 'sessionToken']);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].message.payload, 'progress'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].message.payload, 'score'), false);
});

test('emissão exige curso conhecido e sessão registrada', async () => {
  const unknownCalls = [];
  const unknown = authenticatedClient(unknownCalls);
  await assert.rejects(unknown.issueCourseCertificate('curso-99', 'Ana Silva', true), /Curso conhecido/);
  assert.equal(unknownCalls.length, 0);

  const calls = [];
  const noSession = bridgeClient(calls, { certificateEnabled: true, knownCourses: ['curso-01'], consent: true });
  await assert.rejects(noSession.issueCourseCertificate('curso-01', 'Ana Silva', true), /Cadastro e sessão autenticada/);
  assert.equal(calls.length, 0);
});
