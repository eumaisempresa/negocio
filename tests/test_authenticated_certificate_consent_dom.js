const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = fs.readFileSync(path.join(__dirname, '..', 'integrada', 'euplus-sync-ui.js'), 'utf8');

test('área autenticada oferece emissão e exibição separadas, desmarcadas e com estado desconhecido', () => {
  assert.match(ui, /data-certificate-issue/);
  assert.match(ui, /data-certificate-display/);
  assert.match(ui, /data-action="accept-certificate-consent"/);
  assert.match(ui, /data-action="revoke-certificate-consent"/);
  assert.match(ui, /data-action="accept-certificate-display-consent"/);
  assert.match(ui, /data-action="revoke-certificate-display-consent"/);
  assert.match(ui, /Estado não consultado; nenhuma escolha foi inferida/);
  assert.doesNotMatch(ui, /<input[^>]+data-certificate-(?:issue|display)(?:\s|>)[^>]*checked/);
});

test('alteração autenticada só confirma após saved=true e permite revogação explícita', () => {
  assert.match(ui, /client\[method\]\(expected\)/);
  assert.match(ui, /r\.saved === true/);
  assert.match(ui, /certificateConsent === expected && r\.certificateIssueConsent === expected/);
  assert.match(ui, /certificateDisplayConsent === expected/);
  assert.match(ui, /changeAccountCertificateConsent\('issue',false\)/);
  assert.match(ui, /changeAccountCertificateConsent\('display',false\)/);
  assert.match(ui, /accountCertificateResults=\{ issue: 'unknown', display: 'unknown' \}/);
});
