const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const syncUi = require('../integrada/euplus-sync-ui.js');
const ROOT = path.resolve(__dirname, '..');
const tick = () => new Promise((resolve) => setTimeout(resolve, 25));

function loadApp(hash = '#trilha', { includeAccessPanel = true } = {}) {
  const accessMarkup = includeAccessPanel ? '<section id="euplus-sync-root"></section>' : '';
  const dom = new JSDOM(`<!doctype html><title>EU+ Negócio</title><a class="skip-link" href="#app">Pular para o conteúdo</a><header><nav><a href="#trilha">Trilha</a></nav></header>${accessMarkup}<main id="app" tabindex="-1"></main><p id="save-status"></p><button id="export-backup"></button><button id="clear-data"></button>`, {
    url: `https://local.test/negocio/${hash}`,
    runScripts: 'outside-only',
  });
  const { window } = dom;
  const focusCalls = [];
  const nativeFocus = window.HTMLElement.prototype.focus;
  window.HTMLElement.prototype.focus = function (options) {
    focusCalls.push(this);
    return nativeFocus.call(this, options);
  };
  window.__focusCalls = focusCalls;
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
async function waitForCatalog(window) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (window.EUPlusFrontStagingBridge.getCourses().length === 10) return;
    await tick();
  }
  throw new Error('Catálogo não carregou no tempo esperado.');
}

test('carregamento inicial do catálogo deixa o primeiro Tab alcançar o skip-link', async () => {
  const dom = loadApp('#trilha');
  const { window } = dom;
  await waitForCatalog(window);
  const { document } = window;
  const firstTabStop = [...document.querySelectorAll('a[href],button,input,textarea,select,[tabindex]')]
    .find((element) => element.tabIndex >= 0 && !element.disabled && !element.hidden);
  assert.equal(document.activeElement, document.body);
  assert.equal(firstTabStop, document.querySelector('.skip-link'));
  assert.equal(window.__focusCalls.includes(document.getElementById('app')), false);
  firstTabStop.focus();
  assert.equal(document.activeElement, firstTabStop);
  dom.window.close();
});

test('rerender automático do mesmo catálogo não rouba o foco nem foca main', async () => {
  const dom = loadApp('#trilha');
  const { window } = dom;
  await waitForCatalog(window);
  const skipLink = window.document.querySelector('.skip-link');
  skipLink.focus();
  const mainFocusCount = window.__focusCalls.filter((element) => element === window.document.getElementById('app')).length;
  window.EUPlusFrontStagingBridge.clearLearningState();
  assert.equal(window.document.activeElement, skipLink);
  assert.equal(window.__focusCalls.filter((element) => element === window.document.getElementById('app')).length, mainFocusCount);
  dom.window.close();
});

test('transições reais de rota focam main, e os hashes de acesso continuam focando o painel EU+', async () => {
  const dom = loadApp('#trilha');
  const { window } = dom;
  await waitForCatalog(window);
  const main = window.document.getElementById('app');
  for (const hash of ['#curso/curso-01', '#volume', '#trilha']) {
    window.location.hash = hash;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    assert.equal(window.document.activeElement, main, `destino ${hash} deve focar main`);
  }
  const accessRoot = window.document.getElementById('euplus-sync-root');
  for (const hash of ['#acesso', '#euplus-sync-root']) {
    window.location.hash = hash;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    assert.equal(window.document.activeElement, accessRoot, `destino ${hash} deve focar o painel de acesso`);
    assert.ok(window.__focusCalls.includes(accessRoot));
  }
  dom.window.close();
});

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


test('deep link inicial e transição durante loading focam main somente após currículo final', async () => {
  const direct = loadApp('#curso/curso-01');
  const directMain = direct.window.document.getElementById('app');
  assert.equal(direct.window.__focusCalls.includes(directMain), false, 'loading inicial não deve consumir foco');
  await waitForCatalog(direct.window);
  assert.equal(direct.window.document.activeElement, directMain);
  assert.ok(directMain.querySelector('.page-heading'));
  direct.window.close();

  const changing = loadApp('#trilha');
  const { window } = changing;
  const main = window.document.getElementById('app');
  window.location.hash = '#curso/curso-01';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  assert.notEqual(window.document.activeElement, main, 'não focar placeholder durante loading');
  await waitForCatalog(window);
  assert.equal(window.document.activeElement, main, 'foco da transição aguarda a rota final');
  changing.window.close();
});

test('ambos os hashes de acesso usam main como fallback inicial e após transição se painel não existe', async () => {
  for (const hash of ['#acesso', '#euplus-sync-root']) {
    const initial = loadApp(hash, { includeAccessPanel: false });
    await waitForCatalog(initial.window);
    assert.equal(initial.window.document.activeElement, initial.window.document.getElementById('app'));
    initial.window.close();

    const changed = loadApp('#trilha', { includeAccessPanel: false });
    await waitForCatalog(changed.window);
    changed.window.location.hash = hash;
    changed.window.dispatchEvent(new changed.window.HashChangeEvent('hashchange'));
    assert.equal(changed.window.document.activeElement, changed.window.document.getElementById('app'));
    changed.window.close();
  }
});


test('hashes de acesso iniciais focam painel e rerender do catálogo preserva o destino', async () => {
  for (const hash of ['#acesso', '#euplus-sync-root']) {
    const dom = loadApp(hash);
    await waitForCatalog(dom.window);
    const root = dom.window.document.getElementById('euplus-sync-root');
    assert.equal(dom.window.document.activeElement, root, `${hash}: foco inicial no painel`);
    dom.window.EUPlusFrontStagingBridge.clearLearningState();
    assert.equal(dom.window.document.activeElement, root, `${hash}: foco preservado no rerender`);
    dom.window.close();
  }
});
