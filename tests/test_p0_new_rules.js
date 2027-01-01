const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');

const app = fs.readFileSync('app.js', 'utf8');
const ui = fs.readFileSync('integrada/euplus-sync-ui.js', 'utf8');

test('Negócio insere efetivamente o aviso de sessão do Book e mantém acesso aberto', () => {
  assert.match(app, /data-session-write-notice/);
  assert.match(app, /heading\.appendChild\(sessionNotice\)/);
  assert.match(app, /O Book é opcional e não bloqueia módulo, progressão ou certificado/);
});

test('Negócio mantém fonte única de termos/privacidade e vincula OTP ao e-mail solicitado', () => {
  assert.match(app, /https:\/\/ails\.eumaisempresa\.com\.br\/privacidade\//);
  assert.match(ui, /registrationRequestedEmail/);
  assert.match(ui, /loginRequestedEmail/);
  assert.match(ui, /Solicite novamente o código para este e-mail/);
});
