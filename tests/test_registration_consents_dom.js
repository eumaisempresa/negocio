const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = fs.readFileSync(path.join(__dirname, '..', 'integrada', 'euplus-sync-ui.js'), 'utf8');

test('cadastro apresenta quatro escolhas independentes, opcionais e desmarcadas por padrão', () => {
  for (const field of ['saveProgress', 'certificateConsent', 'certificateDisplayConsent', 'newsConsent']) {
    assert.match(ui, new RegExp(`type="checkbox" name="${field}"`));
  }
  assert.match(ui, /Escolhas opcionais de consentimento/);
  assert.match(ui, /termos para emissão de certificado \(opcional e separado\)/);
  assert.match(ui, /exibição pública do certificado \(opcional e independente\)/);
  assert.match(ui, /novidades \(opcional e separado\)/);
  assert.doesNotMatch(ui, /<input[^>]+checked(?:=|>)/, 'nenhum opt-in pode ser autoaceito');
});

test('registro envia somente contrato oficial e consentimentos de certificado ficam pós-sessão', () => {
  assert.match(ui, /registerAccount\(email,code,profile,reg\.elements\.saveProgress\.checked,reg\.elements\.newsConsent\.checked\)/);
  assert.doesNotMatch(ui, /registerAccount\([^)]*certificateConsent/);
  assert.match(ui, /client\[method\]\(true\)/);
  assert.match(ui, /setCertificateConsent/);
  assert.match(ui, /setCertificateDisplayConsent/);
  assert.doesNotMatch(ui, /client\[method\]\(false\)/);
});

test('somente respostas saved=true e semânticas confirmam; falha oferece retry isolado', () => {
  assert.match(ui, /r\.saved === true/);
  assert.match(ui, /r\.certificateConsent === expected && r\.certificateIssueConsent === expected/);
  assert.match(ui, /r\.certificateDisplayConsent === expected/);
  assert.match(ui, /repita somente esta chamada/);
  assert.match(ui, /retry-certificate-consent/);
  assert.match(ui, /retry-certificate-display-consent/);
  assert.match(ui, /certificateConsentResults\[kind\] === 'confirmed'/);
});
