const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('app.js', 'utf8');
const ui = fs.readFileSync('integrada/euplus-sync-ui.js', 'utf8');
const css = fs.readFileSync('styles.css', 'utf8');
test('P0 prova oficial falha fechada e separa mini-prova de estudo', () => {
  assert.match(app, /MINI-PROVA DE ESTUDO \(NÃO CERTIFICA\)/);
  assert.match(app, /official && official\.available === true && !activeAttempt/);
  assert.match(app, /Prova oficial indisponível: o serviço não confirmou disponibilidade/);
  assert.match(app, /if \(!studyMode && !activeAttempt\) return false/);
  assert.match(app, /data-session-write-notice/);
  assert.match(app, /Book é opcional e não bloqueia módulo, progressão ou certificado/);
});
test('P0 emissão exige sessão, consentimento, elegibilidade oficial e nome completo', () => {
  assert.match(app, /officialEligibilityConfirmed/);
  assert.match(app, /getSessionToken\(\)/);
  assert.match(app, /a prova oficial aprovada com pelo menos 70%/);
  assert.match(app, /Book, quiz e mini-prova não contam/);
});
test('P0 cadastro separa etapas e não libera envio de código com e-mail inválido', () => {
  assert.match(ui, /Etapa 1: enviar código de cadastro/);
  assert.match(ui, /Etapa 2: valide o código/);
  assert.match(ui, /Etapa 3: criar cadastro/);
  assert.match(ui, /request\.disabled=!validEmail\(email\)/);
  assert.doesNotMatch(ui, /data-action="show-register"/);
});
test('P0 consentimentos são empilhados e sem autoaceite', () => {
  assert.match(ui, /type="checkbox" name="saveProgress"/);
  assert.match(ui, /type="checkbox" name="certificateDisplayConsent"/);
  assert.doesNotMatch(ui, /type="checkbox"[^>]+checked/);
  assert.match(css, /consentimentos sempre empilhados/);
});
