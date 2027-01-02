(() => {
  'use strict';

  const STORAGE_KEY = 'euplus.negocio.progress.v1';
  const MIN_BOOK_CHARS = EUPlusProgress.MIN_BOOK_CHARS;
  const MIN_ASSESSMENT_CHARS = EUPlusProgress.MIN_ASSESSMENT_CHARS;
  const app = document.getElementById('app');
  const saveStatus = document.getElementById('save-status');
  const footerSaveStatus = document.getElementById('footer-save-status');
  let courses = [];
  let accessMode = 'public';
  let accountIdentity = null;
  let accountSessionGeneration = 0;
  // Credenciais privadas ficam somente em memória; nunca entram no estado, URL, exportação ou logs.
  let privateRevocationCredentials = [];
  const pendingCertificateDeliveriesByIdentity = Object.create(null);
  const issuedCertificateResults = {};
  let certificateIssueInFlight = false;
  let state = emptyState();
  const finalAttempts = Object.create(null);
  const finalAssessments = Object.create(null);
  const finalAssessmentLoads = Object.create(null);
  let assessmentGeneration = 0;
  let certificateConsentEventCleanup = null;
  function invalidateAssessmentCaches() {
    assessmentGeneration += 1;
    Object.keys(finalAttempts).forEach((courseId) => { delete finalAttempts[courseId]; });
    Object.keys(finalAssessments).forEach((courseId) => { delete finalAssessments[courseId]; });
    Object.keys(finalAssessmentLoads).forEach((courseId) => { delete finalAssessmentLoads[courseId]; });
  }
  function assessmentContext(token, generation) {
    return generation === assessmentGeneration
      && (accessMode !== 'account' || (accountIdentity && accountIdentity === token.identity))
      && (!token.sessionToken || token.sessionToken === (window.EUPlusV23Client?.getSessionToken?.() || ''));
  }

  const CONTRIBUTION_MESSAGE = 'Você recebeu aqui conteúdo de qualidade, do tipo que normalmente custaria alto. Nós disponibilizamos para você crescer, com o EU+ ao seu lado, sem colocar preço no valor do seu desenvolvimento. Se a gratidão pelo que aprendeu te move, faça uma contribuição voluntária pelo link. E compartilhe e divulgue nossas trilhas de formação, para que outras pessoas também recebam.';

  function emptyState() {
    return { modules: {}, books: {}, assessments: {}, certificates: {}, profile: {}, journey: {} };
  }

  function persist(message) {
    if (typeof recordCompletionDates === 'function') recordCompletionDates();
    saveStatus.textContent = message || 'Seu progresso ainda não está sendo salvo na sua conta. Se fechar ou recarregar esta página, as respostas podem se perder.';
    dispatchLearningChange('persist');
  }


  const LEARNING_SECTIONS = ['modules', 'books', 'assessments', 'certificates', 'profile', 'journey'];

  function cloneLearningState(value) { return JSON.parse(JSON.stringify(value)); }
  function isLearningSection(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function validateLearningState(snapshot) {
    return snapshot !== null && typeof snapshot === 'object' && !Array.isArray(snapshot)
      && LEARNING_SECTIONS.every((section) => Object.prototype.hasOwnProperty.call(snapshot, section) && isLearningSection(snapshot[section]));
  }
  // Cópias legadas do localStorage não são associadas a uma identidade verificada.

  function dispatchLearningChange(source, requiresConsent = false) {
    window.dispatchEvent(new CustomEvent('euplus:learning-change', {
      detail: { source, requiresConsent }
    }));
  }

  function setAccountSaveConfirmed(confirmed) {
    if (confirmed !== true) {
      if (footerSaveStatus) footerSaveStatus.textContent = 'O andamento fica neste navegador: não há salvamento em conta nem expurgo automático confirmado.';
      return;
    }
    saveStatus.textContent = 'Andamento salvo na sua conta.';
    if (footerSaveStatus) footerSaveStatus.textContent = 'O andamento está salvo e associado à sua conta.';
  }

  function getLearningState() {
    const snapshot = {};
    LEARNING_SECTIONS.forEach((section) => { snapshot[section] = cloneLearningState(state[section] || {}); });
    return snapshot;
  }

  function replaceLearningState(snapshot, isCurrent) {
    if (typeof isCurrent === 'function' && !isCurrent()) return false;
    if (!validateLearningState(snapshot)) return false;
    let nextState;
    try {
      nextState = { ...emptyState(), ...cloneLearningState(snapshot) };
    } catch (error) {
      saveStatus.textContent = 'O navegador não conseguiu restaurar os dados. O estado atual foi preservado.';
      return false;
    }
    if (typeof isCurrent === 'function' && !isCurrent()) return false;
    state = nextState;
    render();
    return true;
  }

  function el(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function link(label, href, className = 'button button-secondary') {
    const a = el('a', className, label);
    a.href = href;
    return a;
  }

  function actionButton(label, className, callback) {
    const button = el('button', className, label);
    button.type = 'button';
    button.addEventListener('click', callback);
    return button;
  }
  function validRevocationCredential(value) {
    return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value.trim());
  }
  function issuedRevocationCredential(result) {
    const source = result && typeof result === 'object' ? result : {};
    const nested = source.certificate && typeof source.certificate === 'object' ? source.certificate : {};
    const issued = source.issued && typeof source.issued === 'object' ? source.issued : {};
    const token = [source.displayRevocationToken, issued.displayRevocationToken, source.revocationToken, source.revocationCredential, nested.displayRevocationToken, nested.revocationToken, nested.revocationCredential].find(validRevocationCredential);
    return token ? token.trim().toLowerCase() : '';
  }
  function copyPrivateCredential(token, status) {
    if (!validRevocationCredential(token)) return;
    if (window.navigator.clipboard?.writeText) {
      window.navigator.clipboard.writeText(token).then(() => { status.textContent = 'Credencial copiada. Guarde-a em local privado.'; }).catch(() => { status.textContent = 'Não foi possível copiar automaticamente; use o botão de baixar.'; });
      return;
    }
    window.prompt('Copie a credencial privada e guarde-a em local privado:', token);
    status.textContent = 'Credencial pronta para copiar. Não a publique.';
  }
  function downloadPrivateCredential(token, status) {
    if (!validRevocationCredential(token)) return;
    const blob = new Blob([`${token}\n`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'euplus-credencial-revogacao.txt'; anchor.click(); URL.revokeObjectURL(url);
    status.textContent = 'Credencial baixada. Guarde o arquivo em local privado e não o compartilhe.';
  }
  function privateCredentialPanel() {
    const section = el('section', 'panel private-credential-panel no-print');
    section.setAttribute('aria-labelledby', 'private-credential-title');
    section.append(el('h2', '', 'Revogar exibição pública dos certificados desta conta'), el('p', '', 'As credenciais abaixo são privadas. Elas não são códigos públicos, não entram no andamento ou exportação e não são registradas em logs. Usar uma credencial revoga a exibição pública dos certificados associados, sem apagar o certificado.'), el('p', 'field-help', 'Para usar depois, mesmo sem sessão após limpar o vínculo, digite a credencial abaixo.'));
    const title = section.querySelector('h2'); title.id = 'private-credential-title';
    const status = el('p', 'status-line'); status.setAttribute('role', 'status');
    const reveal = el('div', 'private-credential-reveal');
    if (privateRevocationCredentials.length) privateRevocationCredentials.forEach((token, index) => {
      const item = el('div', 'private-credential-item'); const code = el('code', 'private-credential-value', token);
      code.setAttribute('aria-label', `Credencial privada de revogação ${index + 1}`);
      item.append(code, actionButton('Copiar credencial', 'button button-secondary', () => copyPrivateCredential(token, status)), actionButton('Baixar credencial', 'button button-secondary', () => downloadPrivateCredential(token, status))); reveal.appendChild(item);
    });
    else reveal.append(el('p', 'field-help', 'Nenhuma credencial está sendo exibida nesta tela. Ela só aparece após uma emissão que a devolva explicitamente.'));
    const label = el('label', 'field-label', 'Credencial privada para usar depois');
    const input = el('input', 'text-input'); input.type = 'password'; input.autocomplete = 'off'; input.maxLength = 64; input.spellcheck = false; label.htmlFor = 'revocation-credential-input'; input.id = label.htmlFor;
    const revoke = actionButton('Revogar exibição pública', 'button button-secondary', () => {
      const token = input.value.trim();
      if (!validRevocationCredential(token)) { status.textContent = 'Informe uma credencial privada válida de 64 caracteres hexadecimais.'; input.focus(); return; }
      const handler = window.EUPlusCertificateRevocationClient; const revokeByToken = handler && (typeof handler.revokeByToken === 'function' ? handler.revokeByToken : handler.revokeCertificateDisplayByToken);
      if (typeof revokeByToken !== 'function') { status.textContent = 'A integração de revogação está desabilitada; a credencial não foi enviada.'; return; }
      revoke.disabled = true;
      const complete = (result) => { status.textContent = result && result.revoked === true ? 'Exibição pública revogada.' : 'A credencial não foi aceita; nada foi alterado.'; revoke.disabled = false; };
      try {
        const result = revokeByToken.call(handler, token);
        if (result && typeof result.then === 'function') result.then(complete).catch(() => { status.textContent = 'Não foi possível revogar agora; a credencial não foi registrada nesta página.'; revoke.disabled = false; });
        else complete(result);
      } catch (_) { status.textContent = 'Não foi possível revogar agora; a credencial não foi registrada nesta página.'; revoke.disabled = false; }
    });
    section.append(reveal, label, input, revoke, status); return section;
  }
  function receiveIssuedCertificate(result, courseId, issuedForIdentity) {
    if (!courseId || !result || typeof result !== 'object' || result.issued !== true) return false;
    const token = issuedRevocationCredential(result); if (!token) return false;
    const identity = typeof issuedForIdentity === 'string' ? issuedForIdentity : '';
    // Emissão é uma resposta autenticada da sessão que a solicitou. Sem a
    // identidade, ou depois de logout/troca de conta, nunca revelar nem
    // guardar a credencial para uma sessão futura.
    if (!identity || accessMode !== 'account' || identity !== accountIdentity) return false;
    if (privateRevocationCredentials.includes(token)) return false;
    privateRevocationCredentials = [...privateRevocationCredentials, token];
    // A entrega pode chegar durante a emissão. Não destrua o formulário que
    // ainda está aguardando a resposta nem o documento que o handler criará.
    if (location.hash.startsWith('#certificado/') && !certificateIssueInFlight) render();
    return true;
  }
  function restorePendingCertificateDeliveries(identity) {
    const pending = pendingCertificateDeliveriesByIdentity[identity]; if (!identity || !pending) return false;
    delete pendingCertificateDeliveriesByIdentity[identity]; pending.forEach((item) => receiveIssuedCertificate({ issued: true, displayRevocationToken: item.token }, item.courseId, identity)); return pending.length > 0;
  }

  function contributionInvitation() {
    const section = el('section', 'contribution-panel no-print');
    section.setAttribute('aria-label', 'Contribuição voluntária e compartilhamento');
    section.appendChild(el('p', 'contribution-message', CONTRIBUTION_MESSAGE));
    const actions = el('div', 'contribution-actions');
    const contribute = link('Contribuição voluntária', 'https://www.asaas.com/000/c/sn1pse2obv3fpi7w', 'button button-primary');
    const note = el('p', 'contribution-link-note', 'A contribuição é opcional e não condiciona acesso, andamento ou certificado.');
    note.id = 'contribution-link-note';
    contribute.setAttribute('aria-describedby', note.id);
    const status = el('p', 'status-line');
    status.setAttribute('role', 'status');
    const share = actionButton('Compartilhar esta trilha', 'button button-primary', async () => {
      const url = `${window.location.origin}${window.location.pathname}`;
      try {
        if (window.navigator.share) {
          await window.navigator.share({ title: document.title, text: CONTRIBUTION_MESSAGE, url });
          status.textContent = 'Obrigado por compartilhar as trilhas EU+.';
          return;
        }
        if (window.navigator.clipboard?.writeText) {
          await window.navigator.clipboard.writeText(url);
          status.textContent = 'Link da trilha copiado; compartilhe com quem possa se interessar.';
          return;
        }
        window.prompt('Copie o link da trilha para compartilhar:', url);
        status.textContent = 'Link da trilha pronto para copiar.';
      } catch (error) {
        status.textContent = error?.name === 'AbortError'
          ? 'Compartilhamento cancelado.'
          : 'Não foi possível compartilhar agora. Tente copiar o endereço da página.';
      }
    });
    actions.append(contribute, share);
    section.append(actions, note, status);
    return section;
  }

  function sectionHeading(eyebrow, title, copy) {
    const header = el('div', 'section-head');
    const lead = document.createElement('div');
    lead.append(el('p', 'eyebrow', eyebrow), el('h2', '', title));
    header.appendChild(lead);
    if (copy) header.appendChild(el('p', '', copy));
    return header;
  }

  function courseById(id) {
    return courses.find((course) => course.course_id === id);
  }

  function moduleState(courseId, moduleNumber) {
    return state.modules[courseId]?.[String(moduleNumber)] || {};
  }

  function ensureObject(parent, key, childKey) {
    if (!parent[key] || typeof parent[key] !== 'object') parent[key] = {};
    if (childKey && (!parent[key][childKey] || typeof parent[key][childKey] !== 'object')) parent[key][childKey] = {};
    return childKey ? parent[key][childKey] : parent[key];
  }

  function bookValue(courseId, moduleNumber) {
    return state.books[courseId]?.[String(moduleNumber)] || '';
  }

  function courseProgress(course) {
    return EUPlusProgress.courseProgress(course, state);
  }

  function v23AssessmentClient() {
    const client = window.EUPlusV23Client;
    return client
      && typeof client.getFinalAssessment === 'function'
      && typeof client.startFinalAssessment === 'function'
      && typeof client.submitFinalAssessment === 'function'
      && typeof client.getSessionToken === 'function'
      ? client : null;
  }

  function officialAssessmentPassed(result) {
    return !!(result && result.submitted === true && result.passed === true
      && typeof result.score === 'number' && Number.isFinite(result.score) && result.score >= 70 && result.score <= 100);
  }

  function exactCertificateIssueResponse(result, printedName) {
    if (!result || result.issued !== true || typeof result.verificationCode !== 'string'
      || !result.verificationCode.trim() || typeof result.issuedAt !== 'string' || !result.issuedAt.trim()
      || !Number.isFinite(Date.parse(result.issuedAt)) || result.printedName !== printedName) return false;
    const token = result.displayRevocationToken;
    if (token !== undefined && token !== null && !(typeof token === 'string' && (!token.trim() || /^[a-f0-9]{64}$/i.test(token.trim())))) return false;
    return true;
  }

  function certificateDocumentDataComplete(course) {
    return !!(course && typeof course.title === 'string' && course.title.trim()
      && typeof course.summary === 'string' && course.summary.trim()
      && typeof course.objective === 'string' && course.objective.trim()
      && Number.isFinite(course.estimated_workload_hours) && course.estimated_workload_hours > 0
      && Array.isArray(course.modules) && course.modules.length === 7
      && course.modules.every((module) => module && typeof module.title === 'string' && module.title.trim()
        && typeof module.outcome === 'string' && module.outcome.trim()));
  }

  function recordCompletionDates() {
    if (!courses.length) return;
    const certificates = ensureObject(state, 'certificates');
    courses.forEach((course) => {
      if (courseProgress(course).complete && !certificates[course.course_id]?.completedAt) {
        certificates[course.course_id] = { ...certificates[course.course_id], completedAt: new Date().toISOString() };
      }
    });
  }

  function hasLearnerProgress() {
    return ['modules', 'books', 'assessments'].some((key) => Object.values(state[key] || {}).some((entry) => {
      if (typeof entry === 'string') return entry.trim().length > 0;
      return entry && typeof entry === 'object' && Object.keys(entry).length > 0;
    }));
  }

  function nextPendingStep() {
    if (!hasLearnerProgress()) return null;
    for (const course of courses) {
      const progress = courseProgress(course);
      if (progress.complete) continue;
      if (!progress.assessment) return { href: `#prova/${course.course_id}`, title: `${course.title} · mini-prova` };
    }
    return { href: '#volume', title: 'volume final da trilha' };
  }

  function progressBar(value, label) {
    const wrapper = el('div', 'progress-wrap');
    const track = el('div', 'progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', label);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(value));
    const fill = el('div', 'progress-fill');
    fill.style.width = `${value}%`;
    track.appendChild(fill);
    wrapper.appendChild(track);
    return wrapper;
  }

  let pendingRouteFocus = location.hash && location.hash !== '#trilha' ? location.hash : null;
  function setMain(content) {
    app.replaceChildren(content);
    if (['#euplus-sync-root', '#acesso'].includes(location.hash)) {
      const accessRoot = document.getElementById('euplus-sync-root');
      if (accessRoot) {
        accessRoot.scrollIntoView({ block: 'start', behavior: 'instant' });
        accessRoot.setAttribute('tabindex', '-1');
        accessRoot.focus({ preventScroll: true });
        pendingRouteFocus = null;
        return;
      }
      if (!content.classList.contains('loading-panel')) {
        app.focus({ preventScroll: true });
        pendingRouteFocus = null;
      }
      return;
    }
    if (location.hash && location.hash !== '#trilha') app.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
    if (pendingRouteFocus === location.hash && !content.classList.contains('loading-panel')) {
      pendingRouteFocus = null;
      app.focus({ preventScroll: true });
    }
  }

  function renderHome() {
    const page = document.createElement('div');
    const hero = el('section', 'hero');
    const inner = el('div', 'hero-inner');
    const heroCopy = document.createElement('div');
    heroCopy.append(
      el('p', 'eyebrow', 'EU+ NEGÓCIO · TRILHA DE GESTÃO'),
      el('h1', '', 'Mais controle. Mais clareza. Mais gestão.'),
      el('p', 'hero-intro', 'Uma trilha prática para organizar a gestão de um negócio que já está em operação. Diagnostique, defina prioridades e melhore clientes, marketing, vendas, finanças, operações, pessoas e tecnologia com mudanças proporcionais à realidade atual.'),
    );
    const actions = el('div', 'hero-actions');
    const continueStep = nextPendingStep();
    if (continueStep) {
      actions.append(link('Continuar de onde parei →', continueStep.href, 'button button-primary'));
      actions.appendChild(el('span', 'progress-label continue-hint', `Próxima etapa: ${continueStep.title}`));
    }
    actions.append(link('Começar pelo Curso 1 →', `#curso/${courses[0].course_id}`, continueStep ? 'button button-dark' : 'button button-primary'), actionButton('Ver os 10 cursos', 'button button-dark', () => document.getElementById('lista-cursos')?.scrollIntoView({ behavior: 'smooth' })));
    heroCopy.appendChild(actions);
    const totalPassed = courses.reduce((sum, course) => sum + courseProgress(course).modules, 0);
    const totalModules = courses.reduce((sum, course) => sum + course.modules.length, 0);
    const finishedCourses = courses.filter((course) => courseProgress(course).complete).length;
    const stat = el('aside', 'hero-stat');
    stat.setAttribute('aria-label', 'Resumo da jornada');
    stat.append(el('strong', '', '10'), el('span', '', 'cursos para melhorar a gestão de negócios em operação'), el('small', '', `${finishedCourses} de 10 cursos com mini-prova de estudo aprovada · ${totalPassed} de ${totalModules} testes aprovados`));
    inner.append(heroCopy, stat);
    hero.appendChild(inner);
    page.appendChild(hero);

    const summary = el('section', 'overview-panel');
    const overviewTop = el('div', 'overview-top');
    const totalText = el('strong', '', `${totalPassed} de ${totalModules} testes de módulo aprovados`);
    const percent = totalModules ? Math.round((totalPassed / totalModules) * 100) : 0;
    overviewTop.append(totalText, el('span', '', `${percent}% da trilha`));
    summary.append(overviewTop, progressBar(percent, 'Progresso opcional dos testes de módulo'), el('p', 'progress-label', 'Cursos abertos: quizzes, Books e atividades são opcionais. O certificado não tem cobrança; para solicitá-lo, são necessários cadastro autenticado, nome completo, aceite explícito e aprovação da avaliação final oficial com pelo menos 70%. A emissão só ocorre após confirmação do serviço.'));
    page.appendChild(summary);

    const content = el('div', 'content-wrap');
    content.id = 'lista-cursos';
    content.appendChild(sectionHeading('O PERCURSO', 'Do diagnóstico à melhoria contínua', 'A trilha começa pelo diagnóstico do negócio em operação e avança por estratégia, clientes, marketing, vendas, finanças, operações, pessoas e tecnologia. Siga a sequência ou abra o tema que mais ajuda a decisão de gestão do momento.'));
    const grid = el('div', 'course-grid');
    courses.forEach((course, index) => {
      const progress = courseProgress(course);
      const card = el('article', 'course-card');
      const top = el('div', 'course-card-top');
      top.append(el('span', 'course-number', `CURSO ${String(index + 1).padStart(2, '0')} · ${course.modules.length} MÓDULOS`), el('span', 'pill', progress.complete ? 'Concluído' : `${progress.modules}/${progress.total} testes`));
      card.append(top, el('h3', '', course.title), el('p', '', course.summary));
      const mini = el('div', 'progress-mini');
      const activityStatus = progress.complete ? 'Avaliação final aprovada. Quizzes, Book e atividades são opcionais.' : `Book opcional · avaliação final ${progress.assessment ? 'aprovada' : 'pendente'}`;
      mini.append(progressBar(Math.round(progress.modules / progress.total * 100), `Progresso em ${course.title}`), el('p', 'progress-label', activityStatus));
      const courseLink = link(progress.complete ? 'Revisar curso' : 'Abrir curso →', `#curso/${course.course_id}`, 'button button-secondary');
      card.append(mini, courseLink);
      const openCard = (event) => { if (event.target.closest('a,button')) return; window.location.hash = `#curso/${course.course_id}`; };
      card.addEventListener('click', openCard);
      grid.appendChild(card);
    });
    content.appendChild(grid);

    const steps = el('section', 'learning-steps');
    [['01 · Diagnostique','Entenda desempenho, clientes, processos, equipe e recursos atuais.'],['02 · Priorize','Escolha melhorias com base em evidência, valor, risco e capacidade.'],['03 · Melhore','Teste, acompanhe os resultados e consolide o que funcionar.']].forEach(([title, copy]) => {
      const card = el('article', 'step-card');
      card.append(el('strong', '', title), el('p', '', copy));
      steps.appendChild(card);
    });
    content.appendChild(steps);
    page.appendChild(content);
    setMain(page);
  }

  function renderCourse(course) {
    const progress = courseProgress(course);
    const page = document.createElement('div');
    const heading = el('section', 'page-heading');
    heading.append(el('p', 'eyebrow', `EU+ NEGÓCIO · ${course.course_id.replace('curso-', 'CURSO ')}`), el('h1', '', course.title), el('p', '', course.summary), el('p', '', course.objective));
    const meta = el('div', 'course-meta');
    meta.append(el('span', 'pill', '7 módulos'), el('span', 'pill', '1 teste por módulo'), el('span', 'pill', 'Book preenchível'), el('span', 'pill', 'Mini-prova aplicada'));
    heading.appendChild(meta);
    const actions = el('div', 'heading-actions no-print');
    actions.append(link('Abrir o Book do curso', `#book/${course.course_id}`), link(progress.complete ? 'Ver certificado' : 'Requisitos do certificado', `#certificado/${course.course_id}`), link('Voltar à trilha', '#trilha'));
    heading.appendChild(actions);
    page.appendChild(heading);

    const wrap = el('div', 'content-wrap narrow');
    const percent = Math.round(progress.modules / progress.total * 100);
    const summary = el('section', 'panel');
    summary.append(el('div', 'overview-top'), progressBar(percent, `Progresso opcional em ${course.title}`), el('p', 'progress-label', `${progress.modules} de 7 testes aprovados · ${progress.books} de 7 atividades do Book preenchidas · avaliação final ${progress.assessment ? 'registrada localmente' : 'pendente'}; somente a avaliação final oficial é requisito de aprendizagem, e a emissão também exige cadastro autenticado, nome completo, aceite explícito e confirmação do serviço.`));
    wrap.appendChild(summary);
    wrap.appendChild(sectionHeading('SETE PASSOS', 'Escolha um módulo e aplique ao negócio', 'Leia a microaula, experimente a atividade e responda ao teste. Suas anotações ficam no Book deste curso.'));
    const list = el('div', 'module-list');
    course.modules.forEach((module) => {
      const passed = moduleState(course.course_id, module.number).passed;
      const card = el('article', `module-card${passed ? ' is-done' : ''}`);
      card.append(el('span', 'module-index', passed ? '✓' : String(module.number)));
      const info = document.createElement('div');
      info.append(el('h3', '', module.title), el('p', '', module.outcome));
      const moduleLink = link(passed ? 'Revisar módulo' : 'Abrir módulo →', `#curso/${course.course_id}/modulo/${module.number}`, 'button button-secondary');
      card.append(info, moduleLink);
      const openModuleCard = (event) => { if (event.target.closest('a,button')) return; window.location.hash = `#curso/${course.course_id}/modulo/${module.number}`; };
      card.addEventListener('click', openModuleCard);
      list.appendChild(card);
    });
    wrap.appendChild(list);
    const assessment = el('section', 'assessment-card');
    assessment.append(el('p', 'eyebrow', 'AVALIAÇÃO FINAL'), el('h2', '', course.final_assessment.title), el('p', '', course.final_assessment.challenge), el('p', '', 'A aprovação da avaliação final oficial é o requisito de aprendizagem para solicitar o certificado: registre uma entrega concreta e atribua uma nota de 0 a 10 para cada um dos três critérios. A aprovação exige pelo menos 21 de 30 pontos (70%). Quizzes, Book e atividades são opcionais; emissão também exige cadastro autenticado, nome completo, aceite explícito e confirmação do serviço.'));
    assessment.appendChild(link(progress.assessment ? 'Revisar mini-prova' : 'Fazer mini-prova aplicada →', `#prova/${course.course_id}`, 'button button-secondary'));
    wrap.appendChild(assessment);
    page.appendChild(wrap);
    setMain(page);
  }

  function renderModule(course, module) {
    const page = document.createElement('div');
    const heading = el('section', 'page-heading');
    heading.append(el('p', 'eyebrow', `${course.title} · MÓDULO ${module.number} DE 7`), el('h1', '', module.title), el('p', '', module.outcome));
    const actions = el('div', 'heading-actions no-print');
    actions.append(link('← Voltar ao curso', `#curso/${course.course_id}`), link('Abrir Book', `#book/${course.course_id}`));
    heading.appendChild(actions);
    page.appendChild(heading);

    const wrap = el('div', 'content-wrap');
    const layout = el('div', 'module-layout');
    const main = el('article', 'panel lesson-copy');
    main.append(el('p', 'eyebrow', 'MICROAULA'), el('h2', '', 'Uma decisão para levar à gestão'));
    module.lesson.split(/\n\s*\n/).filter(Boolean).forEach((paragraph) => main.appendChild(el('p', '', paragraph)));
    const activity = el('section', 'callout');
    activity.append(el('h3', '', 'Experimente agora'), el('p', '', module.activity));
    main.appendChild(activity);
    if (Array.isArray(module.references) && module.references.length) {
      const references = el('section', 'reference-panel');
      references.appendChild(el('h3', '', 'Fontes oficiais para consulta'));
      const referenceList = el('ul', 'reference-list');
      module.references.forEach((reference) => {
        try {
          const url = new URL(reference.url);
          if (url.protocol !== 'https:') return;
          const item = document.createElement('li');
          const anchor = el('a', 'reference-link', reference.label || url.hostname);
          anchor.href = url.href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          item.appendChild(anchor);
          if (reference.description) item.appendChild(el('p', 'field-help', reference.description));
          referenceList.appendChild(item);
        } catch (error) {
          return;
        }
      });
      if (referenceList.childElementCount) references.appendChild(referenceList);
      if (referenceList.childElementCount) main.appendChild(references);
    }
    const bookLabel = el('label', 'field-label', 'Registre no Book deste curso');
    const bookHelp = el('p', 'field-help', `Consulte o aviso sobre o andamento no início da página para verificar o estado do salvamento. Sem confirmação de salvamento na conta, a resposta pode ser perdida ao recarregar ou fechar. O Book é opcional, não desbloqueia a trilha e não é requisito do certificado. Para acompanhar a atividade, registre ao menos ${MIN_BOOK_CHARS} caracteres; você pode editar depois e imprimir ou salvar o Book em PDF.`);
    const bookArea = el('textarea', 'text-area');
    bookArea.id = 'book-answer';
    bookArea.value = bookValue(course.course_id, module.number);
    bookArea.minLength = MIN_BOOK_CHARS;
    bookLabel.htmlFor = bookArea.id;
    const bookCount = el('p', 'char-count');
    bookCount.setAttribute('role', 'status');
    bookCount.setAttribute('aria-live', 'polite');
    const updateBookCount = () => {
      const length = bookArea.value.trim().length;
      bookCount.textContent = `${length} de ${MIN_BOOK_CHARS} caracteres mínimos`;
      bookCount.className = length >= MIN_BOOK_CHARS ? 'char-count is-valid' : 'char-count';
    };
    updateBookCount();
    main.append(bookLabel, el('p', 'book-prompt', module.book_prompt), bookArea, bookCount, bookHelp);
    bookArea.addEventListener('input', () => {
      const book = ensureObject(state, 'books');
      ensureObject(book, course.course_id)[String(module.number)] = bookArea.value;
      updateBookCount();
      persist();
    });

    const side = el('aside', 'panel');
    side.append(el('p', 'eyebrow', 'TESTE DO MÓDULO'), el('h2', '', 'Confira seu entendimento'));
    const form = document.createElement('form');
    const quizId = `quiz-${course.course_id}-${module.number}`;
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'quiz-options';
    const legend = el('legend', '', module.quiz.question);
    fieldset.appendChild(legend);
    const saved = moduleState(course.course_id, module.number);
    const pendingNotice = el('p', 'status-line pending-test-notice', 'Teste do módulo pendente. Você pode avançar sem concluí-lo; quizzes, Book e atividades não são exigências do certificado.');
    pendingNotice.setAttribute('role', 'note');
    pendingNotice.hidden = saved.passed === true;
    const hasPriorAnswer = saved.selected !== undefined && saved.selected !== null;
    const quizOrder = EUPlusProgress.isValidOptionOrder(saved.order, module.quiz.options.length)
      ? saved.order
      : (hasPriorAnswer || saved.passed ? module.quiz.options.map((_, index) => index) : EUPlusProgress.shuffleOptionOrder(module.quiz.options.length));
    quizOrder.forEach((optionIndex) => {
      const option = module.quiz.options[optionIndex];
      const label = el('label', 'quiz-option');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = quizId;
      input.value = String(optionIndex);
      input.checked = Number(saved.selected) === optionIndex;
      label.append(input, el('span', '', option));
      fieldset.appendChild(label);
    });
    const feedback = el('p', 'status-line');
    feedback.setAttribute('role', 'status');
    const priorFeedback = () => {
      if (saved.passed) {
        feedback.className = 'feedback';
        feedback.textContent = `Teste aprovado. ${module.quiz.explanation}`;
      } else if (saved.selected !== undefined && saved.selected !== null) {
        feedback.className = 'feedback error';
        feedback.textContent = `Resposta registrada. ${module.quiz.explanation} Revise a microaula e tente novamente.`;
      }
    };
    priorFeedback();
    form.append(fieldset, actionButton('Conferir resposta', 'button', () => {}), feedback);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const checked = form.querySelector('input[type="radio"]:checked');
      if (!checked) {
        feedback.className = 'status-line';
        feedback.textContent = 'Escolha uma opção para conferir.';
        return;
      }
      const selected = Number(checked.value);
      const progress = ensureObject(state, 'modules');
      const courseModules = ensureObject(progress, course.course_id);
      const old = courseModules[String(module.number)] || {};
      const correct = selected === module.quiz.answer_index;
      courseModules[String(module.number)] = { ...old, order: quizOrder, selected, passed: old.passed === true || correct };
      const passed = courseModules[String(module.number)].passed;
      persist(correct ? 'Teste aprovado e progresso atualizado neste navegador.' : 'Resposta registrada. Revise e tente novamente.');
      feedback.className = correct ? 'feedback' : 'feedback error';
      feedback.textContent = correct ? `Resposta adequada. ${module.quiz.explanation}` : `Ainda não. ${module.quiz.explanation} Revise a microaula e tente outra opção.`;
      const index = side.querySelector('.module-status');
      if (index) index.textContent = passed ? 'Módulo concluído' : 'Teste pendente';
      if (correct) pendingNotice.hidden = true;
      if (correct) checked.focus();
    });
    const submit = form.querySelector('button');
    submit.type = 'submit';
    side.appendChild(form);
    const moduleStatus = el('p', 'module-status status-line', saved.passed ? 'Módulo concluído' : 'Teste pendente');
    side.appendChild(moduleStatus);
    layout.append(main, side);
    wrap.appendChild(layout);
    wrap.appendChild(pendingNotice);

    const nav = el('div', 'actions-row no-print');
    const prev = course.modules.find((item) => item.number === module.number - 1);
    const next = course.modules.find((item) => item.number === module.number + 1);
    if (prev) nav.appendChild(link('← Módulo anterior', `#curso/${course.course_id}/modulo/${prev.number}`));
    if (next) nav.appendChild(link('Próximo módulo →', `#curso/${course.course_id}/modulo/${next.number}`));
    else nav.appendChild(link('Mini-prova aplicada →', `#prova/${course.course_id}`));
    wrap.appendChild(nav);
    page.appendChild(wrap);
    setMain(page);
  }

  function profileField(labelText, key, placeholder = '') {
    const label = el('label', 'field-label', labelText);
    const input = el('input', 'text-input');
    input.type = 'text';
    input.value = state.profile[key] || '';
    input.placeholder = placeholder;
    input.addEventListener('input', () => {
      state.profile[key] = input.value;
      persist();
    });
    label.htmlFor = `profile-${key}`;
    input.id = `profile-${key}`;
    const group = document.createElement('div');
    group.append(label, input);
    return group;
  }

  function textAreaField(labelText, value, placeholder, onInput, id, minimum = 0) {
    const group = document.createElement('div');
    const label = el('label', 'field-label', labelText);
    const area = el('textarea', 'text-area');
    area.id = id;
    area.value = value || '';
    if (placeholder) area.placeholder = placeholder;
    if (minimum > 0) area.minLength = minimum;
    label.htmlFor = id;
    if (minimum > 0) {
      const count = el('p', 'char-count');
      count.setAttribute('role', 'status');
      count.setAttribute('aria-live', 'polite');
      const updateCount = () => {
        const length = area.value.trim().length;
        count.textContent = `${length} de ${minimum} caracteres mínimos`;
        count.className = length >= minimum ? 'char-count is-valid' : 'char-count';
      };
      updateCount();
      area.addEventListener('input', () => { updateCount(); onInput(area.value); });
      group.append(label, area, count, el('p', 'field-help', `Registre uma resposta própria com pelo menos ${minimum} caracteres para concluir esta atividade.`));
    } else {
      area.addEventListener('input', () => onInput(area.value));
      group.append(label, area);
    }
    return group;
  }

  function renderBook(course) {
    const page = document.createElement('div');
    const heading = el('section', 'page-heading');
    heading.classList.add('no-print');
    heading.append(el('p', 'eyebrow', `EU+ NEGÓCIO · BOOK DO CURSO`), el('h1', '', course.title), el('span', 'pill', 'Book opcional'), el('p', '', 'Este caderno reúne suas respostas dos sete módulos. Consulte o aviso sobre o andamento no início da página para verificar o estado do salvamento. O Book é opcional, não desbloqueia a trilha e não é requisito do certificado. Você pode imprimir ou salvar o Book em PDF.'));
    const sessionNotice = el('p', 'access-note', 'Aviso antes de escrever: sem cadastro e consentimento de salvamento, as respostas ficam somente nesta sessão e podem ser perdidas ao recarregar ou fechar. O Book é opcional e não bloqueia módulo, progressão ou certificado.'); sessionNotice.setAttribute('data-session-write-notice', 'true');
    const actions = el('div', 'heading-actions no-print');
    actions.append(actionButton('Imprimir / salvar em PDF', 'button button-primary', () => window.print()), link('Voltar ao curso', `#curso/${course.course_id}`));
    heading.appendChild(actions);
    heading.appendChild(sessionNotice);
    page.appendChild(heading);

    const wrap = el('div', 'content-wrap narrow');
    const cover = el('section', 'book-cover print-document');
    cover.append(el('p', 'eyebrow', 'CADERNO DE TRABALHO'), el('h2', '', `Book · ${course.title}`), el('p', '', 'Registre progressivamente como o negócio funciona hoje, quais evidências sustentam suas escolhas, que melhorias pretende testar e o que ainda precisa aprender.'));
    const coverGrid = el('div', 'book-cover-grid');
    const nameGroup = profileField('Nome (opcional)', 'name', 'Como gostaria de identificar este caderno');
    const projectGroup = profileField('Empresa / negócio (opcional)', 'project', 'Nome do negócio');
    coverGrid.append(nameGroup, projectGroup);
    cover.appendChild(coverGrid);
    wrap.appendChild(cover);
    course.modules.forEach((module) => {
      const section = el('section', 'book-module print-document');
      section.append(el('p', 'eyebrow', `MÓDULO ${String(module.number).padStart(2, '0')}`), el('h3', '', module.title), el('p', 'book-prompt', module.book_prompt));
      const label = el('label', 'field-label', 'Minha resposta / registro');
      const area = el('textarea', 'text-area');
      area.id = `book-${course.course_id}-${module.number}`;
      area.value = bookValue(course.course_id, module.number);
      area.minLength = MIN_BOOK_CHARS;
      label.htmlFor = area.id;
      const count = el('p', 'char-count');
      count.setAttribute('role', 'status');
      count.setAttribute('aria-live', 'polite');
      const updateCount = () => {
        const length = area.value.trim().length;
        count.textContent = `${length} de ${MIN_BOOK_CHARS} caracteres mínimos`;
        count.className = length >= MIN_BOOK_CHARS ? 'char-count is-valid' : 'char-count';
      };
      updateCount();
      area.addEventListener('input', () => {
        ensureObject(state, 'books', course.course_id)[String(module.number)] = area.value;
        updateCount();
        persist();
      });
      section.append(label, area, count, el('p', 'field-help', `O Book é opcional e não é requisito do certificado. Para acompanhar esta atividade, use pelo menos ${MIN_BOOK_CHARS} caracteres.`));
      wrap.appendChild(section);
    });
    const closing = el('section', 'book-module print-document');
    closing.append(el('p', 'eyebrow', 'SÍNTESE DO CURSO'), el('h3', '', 'O que mudou no meu entendimento?'));
    closing.appendChild(textAreaField('O que aprendi, o que continua incerto e qual será meu próximo passo?', state.journey[course.course_id] || '', 'Registre sua síntese e uma ação que pretende experimentar.', (value) => { state.journey[course.course_id] = value; persist(); }, `journey-${course.course_id}`));
    wrap.appendChild(closing);
    page.appendChild(wrap);
    setMain(page);
  }

  function showFinalAvailabilityStatus(course, heading) {
    const requestGeneration = typeof assessmentGeneration === 'number' ? assessmentGeneration : null;
    const requestIdentity = typeof accountIdentity === 'undefined' ? null : accountIdentity;
    const status = el('p', 'status-line', 'Consultando disponibilidade da prova final…');
    status.setAttribute('role', 'status');
    heading.appendChild(status);
    const client = window.EUPlusFinalAvailabilityClient;
    if (!client || typeof client.getFinalAvailabilityReadOnly !== 'function') {
      status.textContent = 'Não foi possível confirmar a disponibilidade da prova final agora.';
      return;
    }
    try {
      Promise.resolve(client.getFinalAvailabilityReadOnly(course.course_id)).then((result) => {
        if ((requestGeneration !== null && requestGeneration !== assessmentGeneration) || (requestIdentity !== null && requestIdentity !== accountIdentity)) return;
        status.textContent = result && result.available === true
          ? 'Disponibilidade da prova final confirmada pela ponte.'
          : result && result.available === false
            ? 'A prova final não está disponível para consulta neste curso.'
            : 'Não foi possível confirmar a disponibilidade da prova final agora.';
      }).catch(() => {
        if ((requestGeneration !== null && requestGeneration !== assessmentGeneration) || (requestIdentity !== null && requestIdentity !== accountIdentity)) return;
        status.textContent = 'Não foi possível confirmar a disponibilidade da prova final agora.';
      });
    } catch (_) {
      if ((requestGeneration !== null && requestGeneration !== assessmentGeneration) || (requestIdentity !== null && requestIdentity !== accountIdentity)) return;
      status.textContent = 'Não foi possível confirmar a disponibilidade da prova final agora.';
    }
  }

  function renderAssessment(course) {
    const page = document.createElement('div');
    const heading = el('section', 'page-heading');
    const official = finalAssessments[course.course_id];
    const assessmentSpec = official && official.available === true ? official : course.final_assessment;
    heading.append(el('p', 'eyebrow', official && official.available === true ? 'EU+ NEGÓCIO · PROVA OFICIAL' : 'EU+ NEGÓCIO · MINI-PROVA DE ESTUDO (NÃO CERTIFICA)'), el('h1', '', assessmentSpec.title || course.final_assessment.title), el('p', '', assessmentSpec.challenge || course.final_assessment.challenge), el('p', '', `Entregável: ${assessmentSpec.deliverable || course.final_assessment.deliverable}`));
    const actions = el('div', 'heading-actions no-print');
    actions.append(link('← Voltar ao curso', `#curso/${course.course_id}`), link('Abrir Book', `#book/${course.course_id}`));
    heading.appendChild(actions);
    showFinalAvailabilityStatus(course, heading);
    page.appendChild(heading);
    const wrap = el('div', 'content-wrap narrow');
    const panel = el('section', 'assessment-card');
    const candidateClient = v23AssessmentClient();
    const sessionToken = candidateClient?.getSessionToken?.() || '';
    // Guest só pode consultar disponibilidade pública; conteúdo e operações oficiais exigem sessão.
    const remoteClient = sessionToken ? candidateClient : null;
    const requestGeneration = assessmentGeneration;
    const requestIdentity = accountIdentity;
    panel.append(el('p', 'eyebrow', official && official.available === true ? 'PROVA OFICIAL' : 'MINI-PROVA DE ESTUDO'), el('h2', '', official && official.available === true ? 'Prepare a tentativa oficial' : 'Desafio aplicado para estudo'));
    panel.appendChild(el('p', '', official && official.available === true
      ? 'Esta é a prova oficial retornada pelo serviço. O servidor valida a tentativa, os campos obrigatórios e a pontuação; o resultado local nunca cria aprovação.'
      : 'Esta mini-prova é somente para estudo e não libera certificado. Como visitante, somente a disponibilidade pública pode ser consultada; o conteúdo e qualquer tentativa oficial exigem sessão autenticada.'));
    const saved = state.assessments[course.course_id] || {};
    const status = el('p', 'status-line'); status.setAttribute('role', 'status');
    const activeAttempt = remoteClient && finalAttempts[course.course_id]
      && finalAttempts[course.course_id].sessionToken === remoteClient.getSessionToken() ? finalAttempts[course.course_id] : null;
    const rubricCriteria = Array.isArray(assessmentSpec.rubric) ? assessmentSpec.rubric : [];
    const rubricMode = assessmentSpec.rubricMode || assessmentSpec.scoreMode || assessmentSpec.mode || 'numeric';
    if (!official && remoteClient && !finalAssessmentLoads[course.course_id]) {
      finalAssessmentLoads[course.course_id] = requestGeneration;
      status.textContent = 'Carregando conteúdo oficial da prova…';
      Promise.resolve(remoteClient.getFinalAssessment(course.course_id)).then((result) => {
        if (!result || result.available !== true) throw new Error('A avaliação oficial não está disponível para este curso.');
        if (!assessmentContext({ identity: requestIdentity, sessionToken }, requestGeneration)) return;
        finalAssessments[course.course_id] = result; renderAssessment(course);
      }).catch((error) => {
        if ((requestGeneration !== null && requestGeneration !== assessmentGeneration) || (requestIdentity !== null && requestIdentity !== accountIdentity)) return;
        delete finalAssessmentLoads[course.course_id];
        status.textContent = `Não foi possível carregar a prova oficial: ${error?.message || 'falha remota'}`; });
      panel.append(status); wrap.appendChild(panel); page.appendChild(wrap); setMain(page); return;
    }
    const studyMode = !(official && official.available === true);
    const fieldsEnabled = studyMode || Boolean(activeAttempt);
    const textField = textAreaField('Sua entrega', saved.text || '', `Mínimo oficial: ${official?.minTextChars || MIN_ASSESSMENT_CHARS} caracteres.`, (value) => {
      const a = ensureObject(state, 'assessments'); a[course.course_id] = { ...a[course.course_id], text: value, completed: false, remoteValidated: false }; persist();
    }, `assessment-${course.course_id}`, official?.minTextChars || MIN_ASSESSMENT_CHARS);
    const justificationField = textAreaField('Justificativa', saved.justification || '', `Mínimo oficial: ${official?.minJustificationChars || EUPlusProgress.ASSESSMENT_JUSTIFICATION_MIN_CHARS} caracteres.`, (value) => {
      const a = ensureObject(state, 'assessments'); a[course.course_id] = { ...a[course.course_id], justification: value, completed: false, remoteValidated: false }; persist();
    }, `assessment-justification-${course.course_id}`, official?.minJustificationChars || EUPlusProgress.ASSESSMENT_JUSTIFICATION_MIN_CHARS);
    [textField, justificationField].forEach((field) => field.querySelector('textarea')?.toggleAttribute('disabled', !fieldsEnabled));
    panel.append(textField, justificationField, el('h3', '', 'Critérios oficiais retornados pelo serviço'), el('p', '', 'No EU+ Negócio, os três critérios recebem notas inteiras de 0 a 10. A correção e a pontuação oficial são sempre do backend.'));
    const rubric = el('div', 'rubric'); const scoreInputs = [];
    rubricCriteria.forEach((criterion, index) => {
      const label = el('label', 'rubric-score'); const title = typeof criterion === 'string' ? criterion : String(criterion?.criterion || criterion?.title || `Critério ${index + 1}`); const description = typeof criterion === 'string' ? '' : String(criterion?.description || '');
      const copy = el('span', 'rubric-score-copy'); copy.append(el('strong', '', title)); if (description) copy.append(el('span', '', description));
      const input = document.createElement(rubricMode === 'boolean' ? 'input' : 'select'); input.id = `assessment-score-${course.course_id}-${index}`; input.disabled = !fieldsEnabled; input.setAttribute('aria-label', rubricMode === 'boolean' ? `Critério — ${title}` : `Nota de 0 a 10 — ${title}`);
      if (rubricMode === 'boolean') {
        input.type = 'checkbox'; input.checked = saved.rubricScores?.[index] === true;
      } else {
        const placeholder = el('option', '', 'Selecione uma nota'); placeholder.value = ''; placeholder.disabled = true; placeholder.selected = !Number.isSafeInteger(saved.rubricScores?.[index]); input.appendChild(placeholder);
        for (let value = 0; value <= 10; value += 1) { const option = el('option', '', String(value)); option.value = String(value); option.selected = saved.rubricScores?.[index] === value; input.appendChild(option); }
      }
      scoreInputs.push(input); label.append(copy, input); rubric.appendChild(label);
    });
    panel.appendChild(rubric);
    const remoteApproved = saved.remoteValidated === true && saved.officialSubmitted === true && saved.officialPassed === true && typeof saved.officialScore === 'number' && saved.officialScore >= 70 && saved.officialScore <= 100;
    status.textContent = !remoteClient ? 'Prova oficial indisponível: sessão autenticada necessária para consultar o serviço. Esta mini-prova de estudo não certifica.' : !official || official.available !== true ? 'Prova oficial indisponível: o serviço não confirmou disponibilidade. Nenhuma tentativa pode ser iniciada.' : remoteApproved ? `Avaliação oficial aprovada com ${saved.officialScore}%.` : activeAttempt ? 'Tentativa oficial iniciada. Preencha todos os campos obrigatórios e envie uma única vez.' : 'Disponibilidade oficial confirmada. Inicie uma tentativa autenticada; nenhum estado local cria aprovação.';
    const start = remoteClient && official && official.available === true && !activeAttempt ? actionButton('Iniciar avaliação oficial', 'button button-primary', () => {
      const operationGeneration = assessmentGeneration, operationIdentity = accountIdentity, operationToken = remoteClient.getSessionToken();
      start.disabled = true; status.textContent = 'Iniciando avaliação oficial…';
      remoteClient.startFinalAssessment(course.course_id).then((result) => {
        if (!assessmentContext({ identity: operationIdentity, sessionToken: operationToken }, operationGeneration)) return;
        if (!result || result.started !== true || typeof result.attemptToken !== 'string' || !/^[a-f0-9]{64}$/i.test(result.attemptToken.trim())) throw new Error('O serviço não confirmou started=true e um attemptToken válido.');
        finalAttempts[course.course_id] = { attemptToken: result.attemptToken.trim(), sessionToken: operationToken, expiresAt: result.expiresAt }; renderAssessment(course);
      }).catch((error) => {
        if (operationGeneration !== assessmentGeneration || operationIdentity !== accountIdentity) return;
        start.disabled = false; status.textContent = `Não foi possível iniciar a avaliação oficial: ${error?.message || 'falha remota'}`;
      });
    }) : null;
    if (start) panel.appendChild(start);
    const readAssessmentValues = () => ({
      text: panel.querySelector(`#assessment-${course.course_id}`).value.trim(),
      justification: panel.querySelector(`#assessment-justification-${course.course_id}`).value.trim(),
      rubricScores: scoreInputs.map((input) => rubricMode === 'boolean' ? (input.checked ? true : null) : (input.value === '' ? null : Number(input.value)))
    });
    const assessmentIsComplete = () => {
      if (!studyMode && !activeAttempt) return false;
      const values = readAssessmentValues();
      const textMinimum = official?.minTextChars || MIN_ASSESSMENT_CHARS;
      const justificationMinimum = official?.minJustificationChars || EUPlusProgress.ASSESSMENT_JUSTIFICATION_MIN_CHARS;
      return EUPlusProgress.hasMinimumText(values.text, textMinimum)
        && EUPlusProgress.hasMinimumText(values.justification, justificationMinimum)
        && values.rubricScores.length === rubricCriteria.length
        && (rubricMode === 'boolean'
          ? values.rubricScores.every((value) => value === true)
          : values.rubricScores.every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 10));
    };
    const finish = actionButton(studyMode ? 'Concluir mini-prova de estudo' : 'Enviar avaliação oficial', 'button button-primary', () => {
      const localValues = readAssessmentValues();
      if (studyMode) {
        if (!EUPlusProgress.hasMinimumText(localValues.text, MIN_ASSESSMENT_CHARS)) { status.textContent = `Escreva uma entrega com pelo menos ${MIN_ASSESSMENT_CHARS} caracteres.`; return; }
        if (!EUPlusProgress.hasMinimumText(localValues.justification, EUPlusProgress.ASSESSMENT_JUSTIFICATION_MIN_CHARS)) { status.textContent = `Escreva uma justificativa com pelo menos ${EUPlusProgress.ASSESSMENT_JUSTIFICATION_MIN_CHARS} caracteres.`; return; }
        if (rubricMode === 'boolean' || localValues.rubricScores.some((value) => !Number.isSafeInteger(value) || value < 0 || value > 10)) { status.textContent = 'Atribua uma nota inteira de 0 a 10 a cada critério.'; return; }
        const localScore = EUPlusProgress.calculateRubricScore(localValues.rubricScores, rubricCriteria.length);
        if (!localScore) { status.textContent = 'Atribua uma nota inteira de 0 a 10 a cada critério.'; return; }
        const localAssessment = ensureObject(state, 'assessments');
        localAssessment[course.course_id] = { ...localAssessment[course.course_id], text: localValues.text, justification: localValues.justification, rubricScores: localValues.rubricScores, completed: false, studyCompleted: localScore.passed, remoteValidated: false, officialSubmitted: false, officialPassed: false };
        persist(localScore.passed ? 'Mini-prova de estudo aprovada neste navegador; isso não certifica.' : `Mini-prova de estudo registrada com ${localScore.scorePercent}%; abaixo do mínimo.`);
        renderAssessment(course);
        return;
      }
      if (!remoteClient) { status.textContent = 'Sessão autenticada necessária para a prova oficial.'; return; }
      const attempt = finalAttempts[course.course_id]; if (!attempt || attempt.sessionToken !== remoteClient.getSessionToken()) { status.textContent = 'Inicie novamente a avaliação oficial nesta sessão autenticada.'; return; }
      const { text, justification, rubricScores } = readAssessmentValues();
      if (!EUPlusProgress.hasMinimumText(text, official?.minTextChars || MIN_ASSESSMENT_CHARS)) { status.textContent = `Escreva uma entrega com pelo menos ${official?.minTextChars || MIN_ASSESSMENT_CHARS} caracteres.`; return; }
      if (!EUPlusProgress.hasMinimumText(justification, official?.minJustificationChars || EUPlusProgress.ASSESSMENT_JUSTIFICATION_MIN_CHARS)) { status.textContent = `Escreva uma justificativa com pelo menos ${official?.minJustificationChars || EUPlusProgress.ASSESSMENT_JUSTIFICATION_MIN_CHARS} caracteres.`; return; }
      if (rubricMode === 'boolean' ? rubricScores.some((value) => value !== true) : rubricScores.some((value) => !Number.isSafeInteger(value) || value < 0 || value > 10)) { status.textContent = rubricMode === 'boolean' ? 'Responda a cada critério da rubrica.' : 'Atribua uma nota inteira de 0 a 10 a cada critério.'; return; }
      const operationGeneration = assessmentGeneration, operationIdentity = accountIdentity, operationToken = remoteClient.getSessionToken();
      finish.disabled = true; status.textContent = 'Enviando avaliação oficial…';
      remoteClient.submitFinalAssessment(course.course_id, attempt.attemptToken, { text, justification, rubricScores }).then((result) => {
        if (!assessmentContext({ identity: operationIdentity, sessionToken: operationToken }, operationGeneration)) return;
        if (!result || result.submitted !== true || typeof result.score !== 'number' || !Number.isFinite(result.score)) throw new Error('Resposta ambígua: o serviço não confirmou submitted e score.');
        const a = ensureObject(state, 'assessments'); a[course.course_id] = { ...a[course.course_id], text, justification, rubricScores, completed: result.passed === true && result.score >= 70, remoteValidated: true, officialScore: result.score, officialSubmitted: result.submitted === true, officialPassed: result.passed === true, officialFeedback: Array.isArray(result.feedback) ? result.feedback : [] }; persist(result.passed === true && result.score >= 70 ? 'Avaliação oficial aprovada pelo serviço.' : `Avaliação oficial registrada com ${result.score}%; abaixo do mínimo.`); finalAttempts[course.course_id] = null; renderAssessment(course);
      }).catch((error) => {
        if (operationGeneration !== assessmentGeneration || operationIdentity !== accountIdentity) return;
        finish.disabled = false; status.textContent = `Avaliação não aprovada pelo serviço: ${error?.message || 'falha remota'}`;
      });
    });
    const refreshFinishState = () => {
      finish.disabled = !assessmentIsComplete();
    };
    [panel.querySelector(`#assessment-${course.course_id}`), panel.querySelector(`#assessment-justification-${course.course_id}`), ...scoreInputs].forEach((input) => {
      input?.addEventListener('input', refreshFinishState);
      input?.addEventListener('change', refreshFinishState);
    });
    refreshFinishState(); panel.append(status, finish);
    const actionsRow = el('div', 'actions-row no-print'); actionsRow.appendChild(link('Ver requisitos do certificado →', `#certificado/${course.course_id}`, 'button button-secondary')); panel.appendChild(actionsRow);
    if (courseProgress(course).assessment) { const invitation = contributionInvitation(); panel.appendChild(invitation); }
    wrap.appendChild(panel); page.appendChild(wrap); setMain(page);
  }

  function renderCertificate(course) {
    const page = document.createElement('div');
    const wrap = el('div', 'certificate-wrap');
    const progress = courseProgress(course);
    const heading = el('div', 'no-print');
    heading.append(el('p', 'eyebrow', 'EU+ NEGÓCIO · RECONHECIMENTO'), el('h1', '', 'Solicitação de certificado'), el('p', '', `Cursos são abertos. A elegibilidade depende de cadastro, aceite explícito dos termos e autorização de emissão persistidos no serviço, além da avaliação final oficial com pelo menos 70%; quizzes, Book, atividades e progresso são opcionais. A emissão, impressão e exportação dependem da confirmação desses requisitos pelo serviço real; esta versão não emite registros locais.`));
    const req = el('section', 'panel');
    req.append(el('h2', '', 'Requisito do certificado'), el('p', '', 'Somente o serviço real pode confirmar cadastro, aceite explícito dos termos/autorização de emissão e avaliação final oficial aprovada com pelo menos 70%. O resultado local da prova é apenas informativo e não cria elegibilidade.'), el('p', '', `${progress.modules} de 7 quizzes e ${progress.books} de 7 registros do Book acompanhados opcionalmente; eles não bloqueiam o certificado.`));
      const status = el('p', 'feedback', 'A emissão depende da confirmação dos requisitos pelo serviço de certificados.');
    req.appendChild(status);
    wrap.append(heading, req);
    {
      const certificateEnabled = typeof EUPlusMF_CERTIFICATE_ENABLED !== 'undefined' && EUPlusMF_CERTIFICATE_ENABLED === true;
      if (!certificateEnabled) {
        const disabledPanel = el('section', 'panel certificate-disabled no-print');
        disabledPanel.setAttribute('aria-disabled', 'true');
        disabledPanel.append(el('h2', '', 'Certificado indisponível no momento'), el('p', '', 'O serviço de certificados está desligado nesta frente. O formulário permanece oculto e nenhum aceite, nome ou solicitação será enviado. A trilha, o Book, os quizzes e a avaliação final continuam abertos, e não são requisitos entre si.'), el('p', 'status-line', 'A certificação só poderá ser solicitada quando o serviço real for explicitamente ativado e confirmado.'));
        wrap.appendChild(disabledPanel);
        wrap.appendChild(privateCredentialPanel());
        const nav = el('div', 'actions-row no-print');
        nav.append(link('Voltar ao curso', `#curso/${course.course_id}`), link('Voltar à trilha', '#trilha'));
        wrap.appendChild(nav); page.appendChild(wrap); setMain(page);
        return;
      }
      const form = el('section', 'panel no-print');
      const label = el('label', 'field-label', 'Nome completo impresso');
      label.htmlFor = `certificate-name-${course.course_id}`;
      const input = el('input', 'text-input');
      input.id = label.htmlFor; input.type = 'text'; input.autocomplete = 'name';
      input.required = true;
      input.setAttribute('aria-required', 'true');
      input.value = state.certificates[course.course_id]?.name || '';
      const consentLabel = el('label', 'euplus-consent-check');
      const consent = document.createElement('input'); consent.type = 'checkbox'; consent.checked = false; consent.id = `certificate-consent-${course.course_id}`;
      const consentText = el('span', '', 'Li e concordo com os termos do certificado. Aceito expressamente e autorizo o cadastro, o registro permanente dos dados mínimos e a emissão, quando o serviço confirmar todos os requisitos. Este aceite é obrigatório, separado e desmarcado por padrão. '); consentText.appendChild(link('Consultar termos e privacidade (seção 4)', 'https://ails.eumaisempresa.com.br/privacidade/', 'legal-link'));
      consentLabel.append(consent, consentText);
      const publicConsentLabel = el('label', 'euplus-consent-check');
      const publicConsent = document.createElement('input'); publicConsent.type = 'checkbox'; publicConsent.checked = false; publicConsent.id = `certificate-public-consent-${course.course_id}`;
      publicConsentLabel.append(publicConsent, el('span', '', 'Exibição pública (opcional e independente): autorizo revelar somente meu primeiro nome e a data de conclusão quando a integração real estiver ativa. A autorização começa desmarcada e poderá ser revogada no serviço.'));
      const certificateClient = certificateEnabled && window.EUPlusV23Client
        && typeof window.EUPlusV23Client.setCertificateConsent === 'function'
        && typeof window.EUPlusV23Client.setCertificateDisplayConsent === 'function'
        && typeof window.EUPlusV23Client.getCourseCertificationStatus === 'function'
        && typeof window.EUPlusV23Client.issueCourseCertificate === 'function' ? window.EUPlusV23Client : null;
      let issueConsentSaved = false;
      let officialEligibilityConfirmed = false;
      let issueRequestPending = false;
      let certificateIssued = false;
      let certificateRequestGeneration = 0;
      let privateDocument = null;
      let certificateWriteQueue = Promise.resolve();
      const certificateRequestContext = (generation, identity, sessionToken) => generation === certificateRequestGeneration
        && identity === accountIdentity
        && (!sessionToken || sessionToken === (typeof certificateClient?.getSessionToken === 'function' ? certificateClient.getSessionToken() : ''));
      const enqueueCertificateWrite = (operation) => {
        const run = certificateWriteQueue.then(operation, operation);
        certificateWriteQueue = run.catch(() => {});
        return run;
      };
      const printButton = actionButton('Imprimir certificado privado', 'button button-secondary', () => {
        if (!issueConsentSaved || !privateDocument || !document.body.contains(privateDocument)) {
          certStatus.textContent = 'Impressão bloqueada: aceite de emissão persistido e documento privado são necessários.';
          return;
        }
        window['print']();
      });
      printButton.disabled = true;
      const certStatus = el('p', 'status-line', certificateEnabled ? 'Emissão bloqueada: confirme cadastro autenticado, nome completo, consentimento de emissão e prova oficial aprovada com pelo menos 70%. Book, quiz e mini-prova não contam.' : 'Indisponível: o serviço de validação precisa ser ativado; o contrato disponível não confirma persistência dos aceites, envio/validação da avaliação final nem consulta de elegibilidade; a emissão permanece desativada e o serviço de certificados permanece desativado.');
      const refreshIssueButton = () => {
        const name = input.value.trim();
        const hasFullName = name.split(/\s+/).filter(Boolean).length >= 2;
        const authenticated = !!(certificateClient && typeof certificateClient.getSessionToken === 'function' && certificateClient.getSessionToken());
        show.disabled = !certificateEnabled || !certificateClient || !authenticated || !officialEligibilityConfirmed || issueRequestPending
          || certificateIssued || !hasFullName || !consent.checked || !issueConsentSaved
          || !certificateDocumentDataComplete(course);
      };
      const consentButton = actionButton('Salvar aceite de emissão', 'button button-secondary', () => {
        if (!certificateClient) { certStatus.textContent = 'Solicitação indisponível: não há contrato confirmado para persistir o aceite.'; return; }
        const requestedConsent = consent.checked;
        const consentGeneration = ++certificateRequestGeneration;
        const consentIdentity = accountIdentity;
        const consentToken = typeof certificateClient.getSessionToken === 'function' ? certificateClient.getSessionToken() : '';
        issueConsentSaved = false;
        enqueueCertificateWrite(() => certificateClient.setCertificateConsent(requestedConsent)).then((result) => {
          if (!certificateRequestContext(consentGeneration, consentIdentity, consentToken)) return;
          if (!result || result.saved !== true || result.certificateConsent !== requestedConsent || result.certificateIssueConsent !== requestedConsent) throw new Error('O serviço não confirmou saved=true e certificateIssueConsent semântico.');
          issueConsentSaved = requestedConsent === true;
          if (!issueConsentSaved && privateDocument) {
            privateDocument.remove();
            privateDocument = null;
            printButton.disabled = true;
          }
          certStatus.textContent = requestedConsent ? 'Aceite de emissão confirmado pelo serviço. Consultando a prova oficial aprovada…' : 'Aceite de emissão retirado e impressão bloqueada.';
          officialEligibilityConfirmed = false;
          if (requestedConsent && typeof certificateClient.getCourseCertificationStatus === 'function' && typeof certificateClient.getSessionToken === 'function' && certificateClient.getSessionToken()) {
            const eligibilityGeneration = ++certificateRequestGeneration;
            certificateClient.getCourseCertificationStatus(course.course_id).then((eligibility) => {
              if (!certificateRequestContext(eligibilityGeneration, consentIdentity, consentToken) || consent.checked !== requestedConsent) return;
              const finalAssessment = eligibility && eligibility.finalAssessment;
              officialEligibilityConfirmed = eligibility && eligibility.eligible === true && finalAssessment && finalAssessment.submitted === true && finalAssessment.complete === true && finalAssessment.passed === true && typeof finalAssessment.score === 'number' && Number.isFinite(finalAssessment.score) && finalAssessment.score >= 70 && finalAssessment.score <= 100;
              certStatus.textContent = officialEligibilityConfirmed ? 'Requisitos oficiais confirmados: emissão liberada.' : 'Emissão bloqueada: a prova oficial ainda não foi aprovada com pelo menos 70%.';
              refreshIssueButton();
            }).catch(() => {
              if (!certificateRequestContext(eligibilityGeneration, consentIdentity, consentToken)) return;
              officialEligibilityConfirmed = false; certStatus.textContent = 'Emissão bloqueada: não foi possível confirmar a prova oficial aprovada.'; refreshIssueButton();
            });
          }
        }).catch((error) => {
          if (!certificateRequestContext(consentGeneration, consentIdentity, consentToken)) return;
          certStatus.textContent = `Aceite de emissão não confirmado: ${error?.message || 'falha remota'}`;
        }).finally(() => { if (certificateRequestContext(consentGeneration, consentIdentity, consentToken)) refreshIssueButton(); });
      });
      const displayButton = actionButton('Salvar escolha de exibição pública', 'button button-secondary', () => {
        if (!certificateClient) { certStatus.textContent = 'Exibição pública indisponível: serviço desativado.'; return; }
        const displayGeneration = ++certificateRequestGeneration;
        const displayIdentity = accountIdentity;
        const displayToken = typeof certificateClient.getSessionToken === 'function' ? certificateClient.getSessionToken() : '';
        const requestedDisplayConsent = publicConsent.checked;
        enqueueCertificateWrite(() => certificateClient.setCertificateDisplayConsent(requestedDisplayConsent)).then((result) => {
          if (!certificateRequestContext(displayGeneration, displayIdentity, displayToken)) return;
          if (!result || result.saved !== true || result.certificateDisplayConsent !== requestedDisplayConsent) throw new Error('O serviço não confirmou saved=true e certificateDisplayConsent semântico.');
          certStatus.textContent = requestedDisplayConsent ? 'Escolha de exibição pública confirmada pelo serviço.' : 'Exibição pública desativada pelo serviço; o documento privado permanece disponível.';
        }).catch((error) => {
          if (!certificateRequestContext(displayGeneration, displayIdentity, displayToken)) return;
          certStatus.textContent = `Escolha pública não confirmada: ${error?.message || 'falha remota'}`;
        });
      });
      const revokeTermsButton = actionButton('Revogar termos e remover documento', 'button button-secondary', () => {
        if (!certificateClient) { certStatus.textContent = 'Revogação indisponível: serviço desativado.'; return; }
        const requestedRevocation = false;
        const revokeGeneration = ++certificateRequestGeneration;
        const revokeIdentity = accountIdentity;
        const revokeToken = typeof certificateClient.getSessionToken === 'function' ? certificateClient.getSessionToken() : '';
        enqueueCertificateWrite(() => certificateClient.setCertificateConsent(requestedRevocation)).then((result) => {
          if (!certificateRequestContext(revokeGeneration, revokeIdentity, revokeToken)) return;
          if (!result || result.saved !== true || result.certificateConsent !== false || result.certificateIssueConsent !== false) throw new Error('O serviço não confirmou saved=true e revogação semântica dos termos.');
          consent.checked = false;
          issueConsentSaved = false;
          officialEligibilityConfirmed = false;
          if (privateDocument) privateDocument.remove();
          privateDocument = null;
          printButton.disabled = true;
          certStatus.textContent = 'Termos revogados; documento privado removido e impressão bloqueada.';
        }).catch((error) => {
          if (!certificateRequestContext(revokeGeneration, revokeIdentity, revokeToken)) return;
          certStatus.textContent = `Revogação não confirmada: ${error?.message || 'falha remota'}`;
        }).finally(() => { if (certificateRequestContext(revokeGeneration, revokeIdentity, revokeToken)) refreshIssueButton(); });
      });
      const show = actionButton('Solicitar emissão', 'button button-primary', () => {
        const name = input.value.trim();
        if (name.split(/\s+/).filter(Boolean).length < 2) { certStatus.textContent = 'Informe o nome completo para solicitar o certificado.'; input.focus(); return; }
        if (!consent.checked) { certStatus.textContent = 'Aceite expressamente os termos e autorize o cadastro, o registro permanente e a emissão antes de solicitar.'; consent.focus(); return; }
        if (!issueConsentSaved) { certStatus.textContent = 'Salve e aguarde a confirmação saved=true do aceite de emissão antes de solicitar.'; consent.focus(); return; }
        if (!certificateEnabled) { certStatus.textContent = 'Solicitação indisponível: não há contrato confirmado para persistir o aceite, validar a prova oficial e consultar a elegibilidade.'; return; }
        if (!certificateClient || typeof certificateClient.getSessionToken !== 'function' || !certificateClient.getSessionToken()) { certStatus.textContent = 'Emissão bloqueada: cadastro e sessão autenticada são necessários.'; return; }
        if (!officialEligibilityConfirmed) { certStatus.textContent = 'Emissão bloqueada: a prova oficial aprovada com pelo menos 70% ainda não foi confirmada.'; return; }
        if (!certificateDocumentDataComplete(course)) { certStatus.textContent = 'Emissão bloqueada: os dados curriculares necessários ao documento aprovado estão incompletos.'; return; }
        issueRequestPending = true;
        certificateIssueInFlight = true;
        const issueGeneration = ++certificateRequestGeneration;
        const issueIdentity = accountIdentity;
        const issueToken = typeof certificateClient.getSessionToken === 'function' ? certificateClient.getSessionToken() : '';
        const issueContextCurrent = () => certificateRequestContext(issueGeneration, issueIdentity, issueToken);
        refreshIssueButton();
        certStatus.textContent = 'Consultando elegibilidade oficial…';
        certificateClient.getCourseCertificationStatus(course.course_id).then((result) => {
          if (!issueContextCurrent()) return { stale: true };
          const finalAssessment = result && result.finalAssessment;
          if (!result || result.eligible !== true || !finalAssessment || finalAssessment.submitted !== true || finalAssessment.complete !== true || finalAssessment.passed !== true || typeof finalAssessment.score !== 'number' || !Number.isFinite(finalAssessment.score) || finalAssessment.score < 70 || finalAssessment.score > 100) throw new Error('O status remoto não confirmou elegibilidade e avaliação final oficial completa/aprovada.');
          if (!issueContextCurrent()) return { stale: true };
          return certificateClient.issueCourseCertificate(course.course_id, name, true);
        }).then((result) => {
          if (!issueContextCurrent() || result?.stale === true) return;
          if (!exactCertificateIssueResponse(result, name)) throw new Error('A resposta de emissão não confirmou os dados obrigatórios; eventual credencial de revogação pública deve ser válida.');
          privateDocument = el('section', 'certificate-paper certificate-private-document print-document');
          privateDocument.setAttribute('aria-label', 'Certificado de Formação do Negócio');
          const mark = el('div', 'certificate-mark'); mark.append(document.createTextNode('EU'), el('span', 'certificate-plus', '+'));
          const watermark = el('div', 'certificate-watermark'); const watermarkMark = el('span', 'watermark-eu'); watermarkMark.append(document.createTextNode('EU'), el('sup', '', '+')); watermark.appendChild(watermarkMark); watermark.setAttribute('aria-hidden', 'true');
          const issuedDate = new Date(result.issuedAt);
          const formattedDate = Number.isNaN(issuedDate.getTime()) ? result.issuedAt : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeZone: 'America/Sao_Paulo' }).format(issuedDate);
          privateDocument.append(
            watermark, mark,
            el('p', 'certificate-title', 'EU+ NEGÓCIO'),
            el('h1', '', 'Certificado de Formação do Negócio'),
            el('p', 'certificate-name', result.printedName),
            el('p', 'certificate-track', `Frente: EU+ Negócio · Curso: ${course.title}`),
            el('p', 'certificate-workload', `Carga horária: ${course.estimated_workload_hours} horas`),
            el('p', 'certificate-note', 'Este documento registra a conclusão confirmada pelo serviço para o curso acima. Não é diploma oficial nem substitui certificação acadêmica ou profissional.'),
            el('p', 'certificate-date', `Registro de conclusão confirmado pelo serviço em ${formattedDate}`),
            el('p', 'certificate-description', course.summary),
            el('p', 'certificate-description', `Objetivo de aprendizagem: ${course.objective}`)
          );
          const learning = el('section', 'certificate-learning');
          learning.appendChild(el('h2', '', 'Resultados de aprendizagem por módulo'));
          const list = el('ul', 'certificate-learning-list');
          course.modules.forEach((module) => { const item = el('li', 'certificate-learning-item'); item.append(el('strong', '', `Módulo ${module.number} · ${module.title}`), el('span', '', module.outcome)); list.appendChild(item); });
          learning.appendChild(list); privateDocument.appendChild(learning);
          const signatures = el('div', 'certificate-signatures'); const issuer = el('div', 'certificate-signature');
          const signatureImage = document.createElement('img'); signatureImage.className = 'certificate-signature-image'; signatureImage.src = 'assets/bruno-vieira-signature.png'; signatureImage.alt = 'Assinatura de Bruno Vieira';
          issuer.append(signatureImage, el('strong', '', 'Bruno Vieira'), el('span', 'signature-caption', 'Administrador · CRA-ES 28692 · registro em 22/09/2020')); signatures.appendChild(issuer); privateDocument.appendChild(signatures);
          privateDocument.append(el('p', 'certificate-code', `Código de verificação: ${result.verificationCode}`));
          const verificationUrl = `https://trilhas.eumaisempresa.com.br/negocio/validar-certificado.html?serial=${encodeURIComponent(result.verificationCode)}`;
          const verification = el('p', 'certificate-verification'); verification.append('Consulta pública: ', link('validar certificado', verificationUrl, 'certificate-validation-link')); privateDocument.appendChild(verification);
          privateDocument.append(el('p', 'certificate-legal', 'Certificado emitido nos termos do art. 42 da Lei nº 9.394/1996 (LDB)'), el('p', 'certificate-footnote', 'Registro de conclusão das atividades de aprendizagem; não é diploma oficial.'));
          wrap.insertBefore(privateDocument, form);
          wrap.insertBefore(contributionInvitation(), form);
          printButton.disabled = false;
          certificateIssued = true;
          certStatus.textContent = 'Emissão oficial confirmada pelo serviço.';
          show.disabled = true;
        }).catch((error) => {
          if (!issueContextCurrent()) return;
          certStatus.textContent = `Emissão bloqueada: ${error?.message || 'falha remota'}`;
        }).finally(() => {
          if (!issueContextCurrent()) return;
          issueRequestPending = false;
          certificateIssueInFlight = false;
          refreshIssueButton();
        });
      });
      input.addEventListener('input', refreshIssueButton);
      input.addEventListener('change', refreshIssueButton);
      consent.addEventListener('change', refreshIssueButton);
      if (certificateConsentEventCleanup) certificateConsentEventCleanup();
      const certificateConsentListener = (event) => {
        const detail = event.detail || {};
        if (detail.frontId && detail.frontId !== 'negocio') return;
        if (detail.identityKey !== accountIdentity || detail.confirmed !== false || (detail.kind && detail.kind !== 'issue')) return;
        assessmentGeneration += 1;
        certificateRequestGeneration += 1;
        window.EUPlusV23Client?.invalidatePendingRequests?.();
        consent.checked = false; issueConsentSaved = false; officialEligibilityConfirmed = false;
        issueRequestPending = false; certificateIssueInFlight = false; certificateIssued = false;
        if (privateDocument) privateDocument.remove();
        privateDocument = null; printButton.disabled = true;
        certStatus.textContent = 'Consentimento de emissão revogado pelo serviço; documento privado removido e elegibilidade invalidada.';
        refreshIssueButton();
      };
      window.addEventListener('euplus:certificate-consent-changed', certificateConsentListener);
      certificateConsentEventCleanup = () => window.removeEventListener('euplus:certificate-consent-changed', certificateConsentListener);
      form.append(label, input, el('p', 'field-help', 'O nome completo é usado somente para o certificado privado. Cadastro, sessão autenticada, aceite explícito persistido e avaliação final oficial aprovada são necessários; Books, quizzes, atividades e progresso não são enviados nem exigidos como requisito.'), consentLabel, publicConsentLabel, el('p', 'field-help', 'Sem consentimento público separado, nenhuma consulta deve revelar dados. A revogação dos termos remove o documento privado; revogar a exibição pública não remove o documento.'), el('div', 'actions-row no-print'));
      form.querySelector('.actions-row').append(consentButton, displayButton, revokeTermsButton, show, printButton); form.appendChild(certStatus); wrap.appendChild(form);
      refreshIssueButton();
    }
    const nav = el('div', 'actions-row no-print');
    nav.append(link('Voltar ao curso', `#curso/${course.course_id}`), link('Voltar à trilha', '#trilha'));
    wrap.appendChild(nav); page.appendChild(wrap); setMain(page);
  }

  function renderVolume() {
    const page = document.createElement('div');
    const heading = el('section', 'page-heading');
    heading.append(el('p', 'eyebrow', 'EU+ NEGÓCIO · VOLUME FINAL'), el('h1', '', 'Meu volume de gestão'), el('p', '', 'Os dez Books reunidos em um volume. As respostas vêm dos Books de cada curso; acrescente uma síntese final para registrar como a gestão e as prioridades do negócio evoluíram.'));
    const actions = el('div', 'heading-actions no-print');
    actions.append(actionButton('Imprimir / salvar volume em PDF', 'button button-primary', () => window.print()), link('Voltar à trilha', '#trilha'));
    heading.appendChild(actions);
    page.appendChild(heading);
    const wrap = el('div', 'content-wrap');
    const cover = el('section', 'book-cover print-document');
    cover.append(el('p', 'eyebrow', 'EU+ NEGÓCIO'), el('h2', '', 'Volume da jornada'), el('p', '', 'Um registro de perguntas, evidências, experiências e decisões reunido ao longo dos dez cursos.'));
    const grid = el('div', 'book-cover-grid');
    grid.append(profileField('Nome (opcional)', 'name', 'Como gostaria de identificar seu volume'), profileField('Empresa / negócio', 'project', 'Nome do negócio'));
    cover.appendChild(grid);
    wrap.appendChild(cover);
    courses.forEach((course, index) => {
      const chapter = el('section', 'volume-chapter print-document');
      chapter.append(el('p', 'eyebrow', `CURSO ${String(index + 1).padStart(2, '0')}`), el('h2', '', course.title), el('p', '', course.summary));
      course.modules.forEach((module) => {
        const entry = el('div', 'book-module');
        entry.append(el('h3', '', `M${module.number} · ${module.title}`), el('p', 'book-prompt', module.book_prompt), el('p', '', bookValue(course.course_id, module.number) || 'Resposta ainda não registrada.'));
        chapter.appendChild(entry);
      });
      const synthesisLabel = el('label', 'field-label', 'Síntese deste curso');
      const synthesisArea = el('textarea', 'text-area');
      synthesisArea.id = `synthesis-${course.course_id}`;
      synthesisArea.value = state.journey[course.course_id] || '';
      synthesisLabel.htmlFor = synthesisArea.id;
      synthesisArea.addEventListener('input', () => { state.journey[course.course_id] = synthesisArea.value; persist(); });
      chapter.append(synthesisLabel, synthesisArea);
      wrap.appendChild(chapter);
    });
    const final = el('section', 'volume-chapter print-document');
    final.append(el('p', 'eyebrow', 'SÍNTESE DA JORNADA'), el('h2', '', 'O que vou levar para os próximos 90 dias?'));
    const prompts = [
      ['O negócio e os clientes que atendo hoje', 'journeyIdea'],
      ['As evidências mais importantes que reuni', 'journeyEvidence'],
      ['O que mudei na gestão — e por quê', 'journeyLearning'],
      ['Três próximos passos, com datas ou sinais de conclusão', 'journeyNext']
    ];
    prompts.forEach(([label, key]) => final.appendChild(textAreaField(label, state.journey[key] || '', 'Escreva sua síntese.', (value) => { state.journey[key] = value; persist(); }, `journey-${key}`)));
    wrap.appendChild(final);
    page.appendChild(wrap);
    setMain(page);
  }

  function render() {
    // Acesso e cadastro é uma âncora da página, não uma rota de curso.
    // Preserve a home enquanto o navegador rola até o painel, sem 404.
    if (['#euplus-sync-root', '#acesso'].includes(location.hash)) {
      if (courses.length) renderHome();
      return;
    }
    if (!courses.length) {
      const page = el('section', 'loading-panel');
      page.append(el('p', 'eyebrow', 'EU+'), el('h1', '', 'Preparando sua trilha'), el('p', '', 'Carregando os 10 cursos e 70 módulos. Aguarde um instante.'));
      setMain(page);
      return;
    }
    document.querySelectorAll('[data-nav]').forEach((item) => {
      const current = item.dataset.nav === (location.hash.startsWith('#volume') ? 'volume' : 'trilha');
      if (current) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    });
    const parts = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
    if (parts[0] === 'volume') { renderVolume(); return; }
    if (parts[0] === 'curso' && parts[1]) {
      const course = courseById(parts[1]);
      if (!course) { renderHome(); return; }
      if (parts[2] === 'modulo' && parts[3]) {
        const module = course.modules.find((item) => item.number === Number(parts[3]));
        if (module) { renderModule(course, module); return; }
      }
      renderCourse(course);
      return;
    }
    if (parts[0] === 'book' && parts[1]) {
      const course = courseById(parts[1]);
      if (course) { renderBook(course); return; }
    }
    if (parts[0] === 'prova' && parts[1]) {
      const course = courseById(parts[1]);
      if (course) { renderAssessment(course); return; }
    }
    if (parts[0] === 'certificado' && parts[1]) {
      const course = courseById(parts[1]);
      if (course) { renderCertificate(course); return; }
    }
    renderHome();
  }

  const exportButton = document.getElementById('export-backup');
  const clearButton = document.getElementById('clear-data');
  function clearLearningState(reason) {
    invalidateAssessmentCaches();
    state = emptyState();
    privateRevocationCredentials = [];
    Object.keys(pendingCertificateDeliveriesByIdentity).forEach((identity) => { delete pendingCertificateDeliveriesByIdentity[identity]; });
    Object.keys(issuedCertificateResults).forEach((courseId) => { delete issuedCertificateResults[courseId]; });
    if (reason) saveStatus.textContent = reason;
    render();
    dispatchLearningChange('identity-clear', true);
    return true;
  }
  function updateAccountControls() {
    exportButton.hidden = false;
    clearButton.hidden = false;
    saveStatus.textContent = 'Seu progresso ainda não está sendo salvo na sua conta. Se fechar ou recarregar esta página, as respostas podem se perder.';
  }
  exportButton.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), app: 'EU+ Negócio', state: getLearningState() }, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'euplus-negocio-meu-progresso.json';
    a.click();
    URL.revokeObjectURL(url);
    saveStatus.textContent = 'Cópia do progresso baixada para este dispositivo.';
  });
  clearButton.addEventListener('click', () => {
    if (!window.confirm('Apagar o andamento desta sessão? Isso não apaga os dados da sua conta EU+ nem cópias legadas deste navegador.')) return;
    state = emptyState();
    saveStatus.textContent = 'A cópia local foi apagada; o progresso da conta permanece.';
    render();
    dispatchLearningChange('clear-data', true);
  });
  window.addEventListener('beforeprint', () => {
    document.querySelectorAll('#app textarea, #app input[type="text"]').forEach((field) => {
      const mirror = el('div', 'print-value', field.value || ' ');
      field.insertAdjacentElement('afterend', mirror);
      field.classList.add('print-value-source');
    });
  });
  window.addEventListener('afterprint', () => {
    document.querySelectorAll('.print-value').forEach((element) => element.remove());
    document.querySelectorAll('.print-value-source').forEach((field) => field.classList.remove('print-value-source'));
  });
  window.addEventListener('hashchange', () => {
    if (saveStatus.textContent.includes('Teste aprovado')) saveStatus.textContent = accessMode === 'account' ? 'Seu andamento está associado à sua conta.' : 'Andamento disponível neste dispositivo durante o acesso.';
    pendingRouteFocus = location.hash;
    render();
  });
  let curriculumLoading = false;
  let curriculumLoaded = false;
  function syncCourseList() {
    return courses.map((course) => ({
      course_id: course.course_id,
      modules: (Array.isArray(course.modules) ? course.modules : []).map((module) => ({ number: module.number, leadership_profile_tool: module.leadership_profile_tool === true })),
      final_assessment: { rubric: Array.isArray(course.final_assessment && course.final_assessment.rubric) ? course.final_assessment.rubric.map((criterion) => criterion && typeof criterion === 'object' ? { ...criterion } : criterion) : [] }
    }));
  }
  function normalizeLegacyState(legacy) {
    const normalized = {};
    LEARNING_SECTIONS.forEach((section) => { normalized[section] = cloneLearningState(legacy[section] || {}); });
    return normalized;
  }
  window.EUPlusCertificateDelivery = { receiveIssueResult: receiveIssuedCertificate };
  window.EUPlusFrontStagingBridge = {
    getCourses: function () { return syncCourseList(); },
    getProgress: function (course) { return window.EUPlusCourseSyncProgress.deriveCourseMarkers(course, state, 'negocio'); },
    getLearningState: getLearningState,
    clearLearningState: clearLearningState,
    replaceLearningState: replaceLearningState,
    getMode: function () { return accessMode; },
    getAccountIdentity: function () { return accessMode === 'account' ? accountIdentity : ''; },
    normalizeLegacy: normalizeLegacyState
  };
  function loadCurriculum() {
    if (curriculumLoading) return;
    if (curriculumLoaded) { render(); return; }
    curriculumLoading = true;
    fetch('./data/cursos.json')
      .then((response) => { if (!response.ok) throw new Error('Não foi possível carregar o manifesto dos cursos.'); return response.json(); })
      .then(async (manifest) => {
        if (!Array.isArray(manifest) || manifest.length !== 10) throw new Error('A trilha precisa conter os 10 cursos previstos.');
        courses = await Promise.all(manifest.map(async (course) => {
          if (!Array.isArray(course.module_files) || course.module_files.length !== 7) throw new Error(`${course.course_id} precisa apontar para os sete arquivos de módulo.`);
          const modules = await Promise.all(course.module_files.map(async (file, index) => {
            const response = await fetch(`./data/${file}`);
            if (!response.ok) throw new Error(`Não foi possível carregar ${course.course_id}, módulo ${index + 1}.`);
            const module = await response.json();
            if (module.number !== index + 1) throw new Error(`A ordem dos arquivos de ${course.course_id} está inconsistente.`);
            return module;
          }));
          return { ...course, modules };
        }));
        curriculumLoaded = true;
        curriculumLoading = false;
        render();
      })
      .catch((error) => {
        curriculumLoading = false;
        const panel = el('section', 'loading-panel');
        panel.append(el('p', 'eyebrow', 'EU+ NEGOCIO'), el('h1', '', 'Não foi possível abrir os cursos'), el('p', '', `${error.message} Se você abriu o arquivo diretamente, inicie um servidor local conforme as instruções do README.`), link('Recarregar', '#trilha'));
        setMain(panel);
      });
  }
  window.addEventListener('euplus:access-mode-changed', (event) => {
    const detail = event.detail || {};
    if (detail.frontId && detail.frontId !== 'negocio') return;
    const nextMode = detail.mode === 'account' || detail.mode === 'temporary' ? detail.mode : 'public';
    const nextIdentity = typeof detail.identityKey === 'string' ? detail.identityKey : '';
    accountSessionGeneration += 1;
    invalidateAssessmentCaches();
    if (accessMode === 'account' && nextMode === 'public') {
      clearLearningState('A sessão da conta foi encerrada; o estado local foi limpo.');
      accountIdentity = null;
    } else if (nextMode === 'account' && accountIdentity && nextIdentity && accountIdentity !== nextIdentity) {
      clearLearningState('A conta ativa mudou; o estado anterior foi removido.');
    }
    if (nextMode === 'account') accountIdentity = nextIdentity || accountIdentity;
    setAccountSaveConfirmed(false);
    accessMode = nextMode;
    if (accessMode === 'account') restorePendingCertificateDeliveries(accountIdentity);
    updateAccountControls();
    // clearLearningState() may render while the previous mode is still active.
    // Render again after committing the new mode so logout/expiration cannot leave
    // a previously visible Book (or any other learning screen) in the main area.
    render();
    if (accessMode === 'account' && detail.isNewAccount === true) saveStatus.textContent = 'Cadastro recebido; o salvamento em conta ainda não foi confirmado.';
    if (accessMode === 'temporary') saveStatus.textContent = 'Seu progresso ainda não está sendo salvo na sua conta. Se fechar ou recarregar esta página, as respostas podem se perder.';
    loadCurriculum();
  });
  window.addEventListener('euplus:account-consent-changed', (event) => {
    const detail = event.detail || {};
    if (detail.frontId && detail.frontId !== 'negocio') return;
    if (accessMode !== 'account' || detail.identityKey !== accountIdentity) return;
    setAccountSaveConfirmed(detail.saveProgressConsent === true);
  });
  window.addEventListener('euplus:account-save-confirmed', (event) => {
    const detail = event.detail || {};
    if (detail.frontId && detail.frontId !== 'negocio') return;
    if (accessMode === 'account' && detail.saved === true && detail.saveProgressConsent === true && detail.identityKey === accountIdentity) setAccountSaveConfirmed(true);
  });
  updateAccountControls();
  render();
  loadCurriculum();
  window.dispatchEvent(new CustomEvent('euplus:front-ready'));
})();
