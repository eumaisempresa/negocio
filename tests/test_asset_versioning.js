const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.join(__dirname, '..');
const INDEX = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const VERSION = '20261231-certificate-safe-gate-1';

test('página principal referencia todos os assets com a versão uniforme atual', () => {
  const references = [...INDEX.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((reference) => /\.(?:js|css)(?:\?|$)/.test(reference));

  assert.ok(references.length > 0, 'a página principal deve carregar assets JS/CSS');
  for (const reference of references) {
    assert.equal(reference.split('?v=')[1], VERSION, `versão inesperada em ${reference}`);
  }
  assert.doesNotMatch(INDEX, /20261231-readonly-availability|20261229-consent-copy|20261222-rubrica/);
});
