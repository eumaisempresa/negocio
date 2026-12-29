const assert = require('node:assert/strict');
const test = require('node:test');

function bridgeClient(createClient, calls, extra = {}) {
  const listeners = new Set();
  const bridgeLeaf = { length: 0, frames: [] };
  const bridgeWindow = { length: 1, frames: [bridgeLeaf] };
  const hostWindow = {
    location: { href: 'http://local.test/' },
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
          ok: true, result: { saved: true, sessionToken: 'session-test' } });
      };
      queueMicrotask(() => hostWindow.emit({ channel: 'euplus-course-v1', type: 'ready' }));
    }, removeChild() {} },
  };
  return createClient(Object.assign({ enabled: true, bridgeUrl: 'https://bridge.test/exec', bridgeOrigin: 'https://bridge.test', frontId: 'negocio', window: hostWindow, document }, extra));
}

const profile = { firstName: 'Ana', currentRole: 'Analista', desiredRole: 'Gestora', email: 'ana@example.com' };

test('integrado: saveProfile legado é rejeitado sem chamar a ponte', async () => {
  const { createClient } = require('../integrada/euplus-course-client.js');
  const calls = [];
  const client = bridgeClient(createClient, calls, { consent: true, sessionToken: 'session-test' });
  await assert.rejects(client.saveProfile(profile), /saveProfile legado indisponível/);
  await assert.rejects(client.saveProfile(profile, true), /saveProfile legado indisponível/);
  assert.equal(calls.length, 0);
});

test('validação: cliente público expõe somente validação e rejeita ações de escrita', async () => {
  const { createClient, createTransport } = require('../validacao/euplus-course-client.js');
  const calls = [];
  const client = bridgeClient(createClient, calls, { consent: true, sessionToken: 'session-test' });
  assert.equal(typeof client.validateCourseCertificate, 'function');
  assert.equal(Object.prototype.hasOwnProperty.call(client, 'saveProfile'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(client, 'saveCourseProgress'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(client, 'issueCourseCertificate'), false);
  const transport = createTransport({ enabled: true, bridgeUrl: 'https://bridge.test/exec', bridgeOrigin: 'https://bridge.test' });
  await assert.rejects(transport.request('mfSaveCourseProgress', {}), /Ação não permitida/);
  await assert.rejects(transport.request('mfIssueCourseCertificate', {}), /Ação não permitida/);
  assert.equal(calls.length, 0);
  transport.dispose();
});
