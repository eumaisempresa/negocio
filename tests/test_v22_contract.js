const assert = require('node:assert/strict');
const test = require('node:test');
const { createClient } = require('../integrada/euplus-course-client.js');

function bridgeClient(calls) {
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
      return {
        contentWindow: bridgeWindow,
        setAttribute() {},
        style: {},
        parentNode: null,
        set src(value) { this._src = value; },
      };
    },
    body: { appendChild(frame) {
      frame.parentNode = this;
      bridgeLeaf.postMessage = (message, origin) => {
        calls.push({ message, origin });
        hostWindow.emit({ channel: 'euplus-course-v1', type: 'response', requestId: message.requestId, ok: true, result: { saved: true, revision: 2, sessionToken: 'session-v22', accountId: 'account-v22' } });
      };
      queueMicrotask(() => hostWindow.emit({ channel: 'euplus-course-v1', type: 'ready' }));
    }, removeChild() {} },
  };
  return createClient({ enabled: true, bridgeUrl: 'https://bridge.test/exec', bridgeOrigin: 'https://bridge.test', frontId: 'negocio', window: hostWindow, document });
}

const validProgress = { modules: { '1': { passed: true } }, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} };

test('cadastro V22 envia somente email, code, profile e consentimentos booleanos', async () => {
  const calls = [];
  const client = bridgeClient(calls);
  await client.registerAccount(' Ana@Example.com ', '12 3456', { firstName: 'Ana', currentRole: 'Analista', desiredRole: 'Gestora', email: 'Ana@Example.com', whatsapp: '' }, true, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].message.payload, {
    email: 'ana@example.com',
    code: '123456',
    profile: { firstName: 'Ana', currentRole: 'Analista', desiredRole: 'Gestora', email: 'Ana@Example.com', whatsapp: '' },
    saveProgressConsent: true,
    newsConsent: false,
  });
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].message.payload, 'accessToken'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].message.payload, 'frontId'), false);
});

test('salvamento V22 de progresso não envia consent extra', async () => {
  const calls = [];
  const client = bridgeClient(calls);
  client.setSessionToken('session-v22', { saveProgressConsent: true });
  client.setOptIn(true);
  await client.saveCourseProgress('curso-01', validProgress);
  assert.deepEqual(Object.keys(calls[0].message.payload).sort(), ['courseId', 'frontId', 'progress', 'sessionToken']);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].message.payload, 'consent'), false);
});

test('saveCourseProgress envia somente campos mfProgress_ e não altera avaliação local', async () => {
  const calls = [];
  const client = bridgeClient(calls);
  client.setSessionToken('session-v22', { saveProgressConsent: true });
  client.setOptIn(true);
  const localAssessment = { concluida: true, answer: 'avaliação local', score: 100 };
  const input = {
    modulos: { '1': { concluido: true } },
    books: { '2': { concluido: true, text: 'b'.repeat(80) } },
    avaliacoes: { 'mini-prova': localAssessment },
    booksText: 't'.repeat(80),
    evidences: 'e'.repeat(80),
    gestorProfileComplete: true,
    certificates: { local: { preserved: true } },
  };
  await client.saveCourseProgress('curso-01', input);
  const sent = calls[0].message.payload.progress;
  assert.deepEqual(Object.keys(sent).sort(), ['books', 'booksText', 'evidences', 'gestorProfileComplete', 'modulos']);
  assert.deepEqual(sent.modulos, { '1': { concluido: true } });
  assert.deepEqual(sent.books, { '2': { concluido: true, text: 'b'.repeat(80) } });
  assert.equal(sent.booksText, 't'.repeat(80));
  assert.equal(sent.evidences, 'e'.repeat(80));
  assert.equal(sent.gestorProfileComplete, true);
  assert.equal(Object.hasOwn(sent, 'avaliacoes'), false);
  assert.deepEqual(input.avaliacoes['mini-prova'], localAssessment);
  assert.deepEqual(input.certificates, { local: { preserved: true } });
});

test('salvamento V22 de estado envia apenas contrato estrito e aceita revisão zero', async () => {
  const calls = [];
  const client = bridgeClient(calls);
  client.setSessionToken('session-v22', { saveProgressConsent: true });
  client.setOptIn(true);
  await client.saveLearningState({ modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} }, 0);
  assert.deepEqual(Object.keys(calls[0].message.payload).sort(), ['expectedRevision', 'frontId', 'sessionToken', 'state']);
  assert.equal(calls[0].message.payload.expectedRevision, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].message.payload, 'consent'), false);
});

test('estado V22 acima de 18.000 caracteres é bloqueado antes da ponte', async () => {
  const calls = [];
  const client = bridgeClient(calls);
  client.setSessionToken('session-v22', { saveProgressConsent: true });
  client.setOptIn(true);
  await assert.rejects(client.saveLearningState({ text: 'x'.repeat(18001) }, 0), /18\.000/);
  assert.equal(calls.length, 0);
});

test('cadastro V22 aceita false explícito e exige código de seis dígitos', async () => {
  const client = bridgeClient([]);
  await client.registerAccount('a@example.com', '123456', { firstName: 'A', currentRole: 'R', desiredRole: 'D', email: 'a@example.com' }, false, false);
  await assert.rejects(client.registerAccount('a@example.com', '123456', { firstName: 'A', currentRole: 'R', desiredRole: 'D', email: 'a@example.com' }, undefined, false), /Escolha explicitamente/);
  await assert.rejects(client.registerAccount('a@example.com', '12345', { firstName: 'A', currentRole: 'R', desiredRole: 'D', email: 'a@example.com' }, true, false), /6 dígitos/);
});
