const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const ROOT = path.join(__dirname, '..');
const SERIAL = 'EU-' + 'A'.repeat(24);

function load(response, serial = SERIAL) {
  const calls = [];
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'validar-certificado.html'), 'utf8'), { url: 'https://trilhas.example/validar-certificado.html', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.EUPlusMF_BRIDGE_URL = 'https://bridge.example/exec';
  dom.window.EUPlusMF_BRIDGE_ORIGIN = 'https://bridge.example';
  dom.window.EUPlusCourseClient = { createTransport: () => ({ enabled: true, request: async (method, payload) => { calls.push({ method, payload }); return typeof response === 'function' ? response(method, payload) : response; } }) };
  dom.window.eval(fs.readFileSync(path.join(ROOT, 'validacao/validar-certificado.js'), 'utf8'));
  dom.window.document.getElementById('serial').value = serial;
  dom.window.document.getElementById('validation-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  return { dom, calls };
}
function tick() { return new Promise((resolve) => setImmediate(resolve)); }
function valid() { return { valid: true, firstName: 'Ana', date: '2026-12-22', ignored: 'não deve aparecer' }; }

test('consulta o serial e exibe somente primeiro nome e data do contrato V18', async () => {
  const { dom, calls } = load(valid()); await tick();
  try {
    const result = dom.window.document.getElementById('validation-result');
    assert.equal(result.hidden, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'mfValidateCourseCertificate');
    assert.equal(calls[0].payload.serial, SERIAL);
    assert.match(result.textContent, /Ana/);
    assert.match(result.textContent, /2026-12-22/);
    assert.doesNotMatch(result.textContent, /ignored|verificationCode|curso|status/);
    assert.equal(dom.window.document.getElementById('public-consent'), null);
    assert.equal(dom.window.document.getElementById('revoke-consent'), null);
  } finally { dom.window.close(); }
});

test('aceita resposta dentro de wrapper e ignora campos extras', async () => {
  const { dom } = load({ ok: true, result: valid() }); await tick();
  try { assert.equal(dom.window.document.getElementById('validation-result').hidden, false); } finally { dom.window.close(); }
});

for (const [name, response] of [
  ['valid falso', { valid: false, firstName: 'Ana', date: '2026-12-22' }],
  ['primeiro nome com espaço', { valid: true, firstName: 'Ana Maria', date: '2026-12-22' }],
  ['primeiro nome com marcação', { valid: true, firstName: '<img>', date: '2026-12-22' }],
  ['data fora do formato ISO', { valid: true, firstName: 'Ana', date: '22/12/2026' }],
  ['data inexistente', { valid: true, firstName: 'Ana', date: '2026-02-30' }],
  ['campos do contrato ausentes', { valid: true, printedName: 'A***', date: '2026-12-22' }],
]) test(`falha fechada para ${name}`, async () => {
  const { dom } = load(response); await tick();
  try { assert.equal(dom.window.document.getElementById('validation-result').hidden, true); } finally { dom.window.close(); }
});

test('formato inválido não consulta nem exibe resultado', async () => {
  const { dom, calls } = load(valid(), 'EU-INVALIDO'); await tick();
  try { assert.equal(calls.length, 0); assert.equal(dom.window.document.getElementById('validation-result').hidden, true); assert.match(dom.window.document.getElementById('validation-status').textContent, /formato/); } finally { dom.window.close(); }
});

test('não exibe mensagem de erro do backend', async () => {
  const { dom } = load(() => { throw new Error('Nome Privado: conteúdo não aprovado'); }); await tick();
  try { assert.doesNotMatch(dom.window.document.body.textContent, /Nome Privado|conteúdo não aprovado/); assert.match(dom.window.document.body.textContent, /Não foi possível consultar agora/); } finally { dom.window.close(); }
});
