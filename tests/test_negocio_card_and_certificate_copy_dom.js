const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const syncUi = require('../integrada/euplus-sync-ui.js');
const ROOT = path.resolve(__dirname, '..');
const tick = () => new Promise((resolve) => setTimeout(resolve, 25));

function loadApp(hash = '#trilha') {
  const dom = new JSDOM('<!doctype html><title>EU+ Negócio</title><main id="app"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button>', {
    url: `https://local.test/negocio/${hash}`,
    runScripts: 'outside-only',
  });
  const { window } = dom;
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.fetch = (url) => {
    const relative = String(url).replace(/^\.\/data\//, '');
    const file = path.resolve(ROOT, 'data', relative);
    if (!file.startsWith(`${path.resolve(ROOT, 'data')}${path.sep}`)) throw new Error('Asset fora do diretório local de dados.');
    return Promise.resolve({ ok: true, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) });
  };
  window.eval(fs.readFileSync(path.join(ROOT, 'progress.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(ROOT, 'integrada/euplus-course-progress.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  return dom;
}

test('cards de curso e módulo têm um link focável, não um link aninhado no contêiner; área externa segue clicável', async () => {
  const dom = loadApp();
  const { window } = dom;
  await tick();
  const courses = [...window.document.querySelectorAll('.course-card')];
  assert.equal(courses.length, 10);
  for (const card of courses) {
    assert.notEqual(card.getAttribute('role'), 'link');
    assert.equal(card.hasAttribute('tabindex'), false);
    assert.equal(card.querySelectorAll('a').length, 1);
  }
  courses[0].querySelector('h3').click();
  assert.equal(window.location.hash, '#curso/curso-01');
  await tick();
  const modules = [...window.document.querySelectorAll('.module-card')];
  assert.equal(modules.length, 7);
  for (const card of modules) {
    assert.notEqual(card.getAttribute('role'), 'link');
    assert.equal(card.hasAttribute('tabindex'), false);
    assert.equal(card.querySelectorAll('a').length, 1);
  }
  modules[2].querySelector('h3').click();
  assert.equal(window.location.hash, '#curso/curso-01/modulo/3');
  dom.window.close();
});

test('texto da tela distingue elegibilidade, requisitos de emissão e ausência de cobrança', async () => {
  const dom = loadApp();
  const { window } = dom;
  await tick();
  const homeCopy = window.document.querySelector('.overview-panel .progress-label').textContent;
  for (const phrase of ['não tem cobrança', 'cadastro autenticado', 'nome completo', 'aceite explícito', 'avaliação final oficial', '70%', 'confirmação do serviço']) {
    assert.ok(homeCopy.includes(phrase), `resumo da trilha não esclarece: ${phrase}`);
  }
  window.location.hash = '#curso/curso-01';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await tick();
  const assessmentCopy = window.document.querySelector('.assessment-card').textContent;
  for (const phrase of ['requisito de aprendizagem', 'cadastro autenticado', 'aceite explícito', 'confirmação do serviço']) {
    assert.ok(assessmentCopy.includes(phrase), `tela de curso não esclarece: ${phrase}`);
  }
  dom.window.close();
});

test('Book e módulo remetem ao estado de salvamento sem afirmar que a conta está sempre não confirmada', async () => {
  const dom = loadApp('#book/curso-01');
  const { window } = dom;
  await tick();
  let content = window.document.querySelector('#app').textContent;
  assert.match(content, /Consulte o aviso sobre o andamento/);
  assert.doesNotMatch(content, /o salvamento em conta não está confirmado/);
  window.location.hash = '#curso/curso-01/modulo/1';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await tick();
  content = window.document.querySelector('#app').textContent;
  assert.match(content, /Sem confirmação de salvamento na conta/);
  assert.doesNotMatch(content, /o salvamento em conta não está confirmado/);
  dom.window.close();
});

test('Etapa 3 está rotulada no formulário sem enviar solicitação de cadastro', () => {
  const dom = new JSDOM('<section id="root"></section>');
  const root = dom.window.document.querySelector('#root');
  const calls = [];
  const client = {
    isEnabled: true,
    setOptIn() {},
    isOptedIn: () => false,
    clearSession() {},
    requestRegistrationCode: async () => { calls.push('request-code'); return {}; },
    registerAccount: async () => { calls.push('register'); return {}; },
  };
  const mounted = syncUi.mount({ root, frontId: 'negocio', client, eventTarget: dom.window, getState: () => ({ modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} }) });
  const stageButton = mounted.panel.querySelector('[data-register] button[type="submit"]');
  assert.equal(stageButton.textContent, 'Etapa 3: criar cadastro');
  assert.match(mounted.panel.querySelector('[data-registration-stage]').textContent, /Etapa 2: valide o código/);
  assert.deepEqual(calls, []);
  mounted.destroy();
  dom.window.close();
});
