const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const ROOT = path.join(__dirname, '..');
function loadUi(hash = '#curso/curso-07/modulo/1') {
  const dom = new JSDOM('<!doctype html><title>EU+</title><main id="app"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button>', { url: 'http://localhost/negocio/' + hash, runScripts: 'outside-only' });
  dom.window.scrollTo = () => {};
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  dom.window.fetch = () => Promise.resolve({ ok: true, json: async () => [{ course_id: 'curso-07', module_files: [], modules: [] }] });
  dom.window.eval(fs.readFileSync(path.join(ROOT, 'progress.js'), 'utf8'));
  dom.window.eval(fs.readFileSync(path.join(ROOT, 'integrada', 'euplus-course-progress.js'), 'utf8'));
  dom.window.eval(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  return dom;
}
test('app permanece público e não transforma evento de acesso em gate', () => {
  const dom = loadUi();
  const { window } = dom;
  assert.equal(window.EUPlusFrontStagingBridge.getMode(), 'public');
  window.dispatchEvent(new window.CustomEvent('euplus:access-mode-changed', { detail: { mode: 'locked', frontId: 'negocio' } }));
  assert.equal(window.EUPlusFrontStagingBridge.getMode(), 'public');
  assert.doesNotMatch(window.document.getElementById('app').textContent, /Confirme seu e-mail/);
  dom.window.close();
});
test('rota direta não exibe gate de acesso', () => {
  const dom = loadUi('#curso/curso-07');
  assert.doesNotMatch(dom.window.document.getElementById('app').textContent, /Valide seu e-mail|Confirme seu e-mail/);
  dom.window.close();
});
