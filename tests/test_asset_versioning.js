const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.join(__dirname, '..');
const INDEX = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const VERSION = '20270101-p0-negocio-3';
const FOCUS_VERSION = '20270101-mobile-focus-1';

test('página principal aplica a versão nova aos assets alterados e preserva as demais versões', () => {
  const references = [...INDEX.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((reference) => /\.(?:js|css|svg)(?:\?|$)/.test(reference));

  assert.ok(references.length > 0, 'a página principal deve carregar assets versionados');
  for (const reference of references) {
    const expectedVersion = reference.startsWith('styles.css?') || reference.startsWith('app.js?')
      ? FOCUS_VERSION
      : VERSION;
    assert.equal(reference.split('?v=')[1], expectedVersion, `versão inesperada em ${reference}`);
  }
  assert.doesNotMatch(INDEX, /20261231-readonly-availability|20261229-consent-copy|20261222-rubrica/);
});
