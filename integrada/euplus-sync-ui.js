/* EU+ Access UI — conteúdo aberto; cadastro/sincronização opcionais quando backend estiver ativo. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EUPlusSyncUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var FRONTS = ['empreender', 'negocio', 'gestor', 'vida', 'missao'];
  var LEGACY_SESSION_KEY = 'euplus:multifront:session:v1';
  var ACCESS_KEY_PREFIX = 'euplus:course-access:v1:';
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function text(v, max) { return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max || 200) : ''; }
  function escapeText(v) { return text(v, 500); }
  function courseId(course) { var c = obj(course); return text(c.course_id || c.courseId || c.id, 120); }
  function confirmReceivedCode(client, email, code, accountLogin) { return accountLogin ? client.confirmEmailCode(email, code) : Promise.reject(new Error('Código de acesso temporário não é suportado.')); }
  function sanitizeProfile(raw) { var p = obj(raw); return { firstName: text(p.firstName, 60), currentRole: text(p.currentRole, 120), desiredRole: text(p.desiredRole, 120), email: text(p.email, 254).toLowerCase(), whatsapp: text(p.whatsapp, 30) }; }
  function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email); }
  function validProfile(p) { return !!(p && p.firstName && p.currentRole && p.desiredRole && validEmail(p.email)); }
  function flags(value) { var out = {}; Object.keys(obj(value)).forEach(function (k) { var v = obj(value)[k]; if (v === true || v.concluido === true || v.concluida === true) out[k] = true; }); return out; }
  function mergeRemoteFlags(local, remote) { var a = obj(local), b = obj(remote), result = { modulos: {}, books: {}, avaliacoes: {} }; ['modulos', 'modules', 'books'].forEach(function (g) { var target = g === 'modules' ? 'modulos' : g; Object.assign(result[target], flags(a[g]), flags(b[g])); }); Object.assign(result.avaliacoes, flags(a.avaliacoes || a.miniProva), flags(b.avaliacoes || b.miniProva)); if (a.gestorProfileComplete === true || b.gestorProfileComplete === true) result.gestorProfileComplete = true; return result; }
  function accessStore(storage, frontId) {
    var s = storage || (typeof localStorage !== 'undefined' ? localStorage : null), key = ACCESS_KEY_PREFIX + text(frontId, 40);
    return {
      read: function () { if (!s) return null; try { var v = JSON.parse(s.getItem(key) || 'null'); return v && v.frontId === frontId && v.accessToken ? v : null; } catch (_) { return null; } },
      write: function (v) { if (s) s.setItem(key, JSON.stringify({ frontId: frontId, accessToken: text(v && v.accessToken, 4096), expiresAt: text(v && v.expiresAt, 80) })); },
      clear: function () { if (s) s.removeItem(key); }
    };
  }
  function clearClientSession(client) {
    if (!client) return;
    if (typeof client.setOptIn === 'function' && typeof client.isOptedIn === 'function' && client.isOptedIn()) client.setOptIn(false);
    if (typeof client.clearSession === 'function') client.clearSession();
  }
  function isExpiredAccessError(error, saved) {
    var expiresAt = saved && saved.expiresAt ? Date.parse(saved.expiresAt) : NaN;
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) return true;
    var code = text(error && (error.code || error.errorCode || error.name), 80).toLowerCase();
    var message = text(error && error.message || error, 300).toLowerCase();
    return /access[_ -]?expired|token[_ -]?expired|expired|expirad|401|unauthoriz/.test(code + ' ' + message)
      || /invalid[^a-z]+token|token[^a-z]+invalid/.test(code + ' ' + message);
  }
  function clone(value) { try { return JSON.parse(JSON.stringify(value == null ? {} : value)); } catch (_) { return {}; } }
  function same(a, b) { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } }
  function hasGenuineLearningState(value) { var x = obj(value), sections = ['modules', 'books', 'assessments', 'certificates', 'profile', 'journey']; return sections.some(function (key) { var section = x[key]; return section && typeof section === 'object' && Object.keys(section).length > 0; }); }
  function errorText(e) { var message = text(e && e.message || e, 300); if (/tempo esgotado/i.test(message)) return 'A tentativa demorou demais. Tente novamente; se o código já chegou, digite-o sem pedir outro.'; return message || 'Erro desconhecido.'; }
  function createCoordinator(options) {
    var o = options || {}, optedIn = false, closed = false, client = o.client || null;
    var generation = 0, revision = 0, conflict = null, timer = null, queue = Promise.resolve(), activeIdentity = null;
    function requireOptIn() { if (closed) throw new Error('Componente encerrado.'); if (!optedIn) throw new Error('Cadastro e consentimento necessários antes de sincronizar.'); }
    function getCourses() { return typeof o.getCourses === 'function' ? (o.getCourses() || []) : []; }
    function localState() { return typeof o.getState === 'function' ? clone(o.getState() || {}) : {}; }
    function optIn() { if (closed) throw new Error('Componente encerrado.'); optedIn = true; generation += 1; if (client && typeof client.setOptIn === 'function') client.setOptIn(true); return true; }
    function setIdentity(identity) {
      if (closed) throw new Error('Componente encerrado.');
      var next = text(identity, 4096);
      if (!next) throw new Error('Identidade da conta ausente.');
      if (activeIdentity && activeIdentity !== next) {
        generation += 1; conflict = null;
        if (timer) { clearTimeout(timer); timer = null; }
        if (typeof o.clearState === 'function') o.clearState();
      }
      activeIdentity = next; optedIn = true; generation += 1;
      if (client && typeof client.setOptIn === 'function') client.setOptIn(true);
      return next;
    }
    function optOut() { generation += 1; activeIdentity = null; optedIn = false; conflict = null; if (timer) { clearTimeout(timer); timer = null; } if (client && typeof client.setOptIn === 'function' && client.isOptedIn && client.isOptedIn()) client.setOptIn(false); }
    function enqueue(fn) { var run = queue.then(fn, fn); queue = run.catch(function () {}); return run; }
    function conflictError(message, state, rev) { return Object.assign(new Error(message), { conflict: true, state: clone(state || {}), revision: rev }); }
    function currentGeneration(g) { return !closed && g === generation && optedIn; }
    function guardedReplaceState(state, g) {
      if (!currentGeneration(g) || typeof o.replaceState !== 'function') return Promise.resolve({ stale: true });
      var result;
      try {
        // The adapter contract must check this guard immediately before mutating state.
        result = o.replaceState(clone(state), function () { return currentGeneration(g); });
      } catch (error) {
        return Promise.reject(error);
      }
      return Promise.resolve(result).then(function (ok) {
        if (!currentGeneration(g)) return { stale: true };
        if (ok === false) throw new Error('O andamento remoto não foi aplicado.');
        return { applied: true };
      });
    }
    function saveSnapshot(snapshot, expected) {
      requireOptIn(); var sent = clone(snapshot), g = generation;
      return Promise.resolve(client.saveLearningState(sent, expected)).catch(function (error) {
        var message = errorText(error);
        if (!/conflito de revis[aã]o/i.test(message)) return Promise.reject(error);
        if (!client || typeof client.getLearningState !== 'function') return Promise.reject(Object.assign(error, { conflict: true }));
        return Promise.resolve(client.getLearningState()).then(function (remote) {
          if (g !== generation || !optedIn || !remote || remote.found !== true) return Promise.reject(Object.assign(error, { conflict: true }));
          return guardedReplaceState(remote.state || {}, g).then(function (result) {
            if (result.stale) return Promise.reject(Object.assign(error, { conflict: true }));
            revision = remote.revision || 0;
            conflict = null;
            return Promise.reject(Object.assign(error, { conflict: true, reloaded: true, revision: revision }));
          });
        }).catch(function (reloadError) {
          if (reloadError === error || reloadError && reloadError.conflict) return Promise.reject(reloadError);
          return Promise.reject(Object.assign(error, { conflict: true }));
        });
      }).then(function (result) {
        if (g !== generation || !optedIn) return { stale: true };
        if (result && result.conflict === true) { conflict = { localState: sent, remoteState: clone(result.state || {}), remoteRevision: result.revision }; return Promise.reject(conflictError('Conflito de versão; escolha local ou remoto.', result.state, result.revision)); }
        if (!result || result.saved !== true) throw new Error('Salvamento não confirmado pelo servidor.');
        revision = result.revision == null ? expected : result.revision;
        var current = same(localState(), sent);
        if (current && typeof o.onSaved === 'function') { var savedResult = { saved: true, revision: revision }; if (result && (result.saveProgressConsent === true || result.saveProgressConsent === false)) savedResult.saveProgressConsent = result.saveProgressConsent; o.onSaved(savedResult); }
        if (!current && optedIn && !conflict) scheduleAutosave();
        return current ? { saved: true, revision: revision } : { saved: false, superseded: true, revision: revision };
      });
    }
    function fullSync() {
      requireOptIn();
      if (!client || typeof client.getLearningState !== 'function' || typeof client.saveLearningState !== 'function') return Promise.reject(new Error('Sincronização não configurada.'));
      var g = generation;
      return enqueue(function () { if (g !== generation || !optedIn) return Promise.resolve({ stale: true }); return Promise.resolve(client.getLearningState()).then(function (remote) {
        if (g !== generation) return { stale: true };
        var local = localState(), found = remote && remote.found === true, remoteState = found ? (remote.state || {}) : null;
        revision = found ? (remote.revision || 0) : 0;
        if (found && !hasGenuineLearningState(local)) {
          if (typeof o.replaceState !== 'function') return Promise.reject(new Error('Restauração local indisponível.'));
          return guardedReplaceState(remoteState, g).then(function (result) {
            if (result.stale) return result;
            if (same(localState(), remoteState)) {
              if (typeof o.onSaved === 'function') { var restoredResult = { saved: true, restored: true, revision: revision }; if (remoteState && (remoteState.saveProgressConsent === true || remoteState.saveProgressConsent === false)) restoredResult.saveProgressConsent = remoteState.saveProgressConsent; o.onSaved(restoredResult); }
            } else if (optedIn && !conflict) scheduleAutosave();
            return { restored: true, saved: true, revision: revision, courses: getCourses().length };
          });
        }
        if (found && !same(local, remoteState)) { conflict = { localState: local, remoteState: clone(remoteState), remoteRevision: revision }; return Promise.reject(conflictError('Há versões diferentes. Escolha qual manter.', remoteState, revision)); }
        return saveSnapshot(local, revision).then(function (result) { return result.stale || result.saved !== true ? result : { saved: true, revision: result.revision, courses: getCourses().length }; });
      }); });
    }
    function scheduleAutosave() { if (closed || !optedIn || conflict || timer) return; timer = setTimeout(function () { timer = null; flushAutosave(); }, Number(o.debounceMs) || 220); }
    function flushAutosave() { if (closed || !optedIn || conflict) return Promise.resolve({ skipped: true }); var g = generation; return enqueue(function () { if (g !== generation || !optedIn || conflict) return { stale: true }; return saveSnapshot(localState(), revision); }); }
    function onLearningChange(event) { var d = event && event.detail || {}; if (!closed && optedIn && d.requiresConsent !== true) scheduleAutosave(); }
    function resolveConflict(choice) {
      if (!conflict) return Promise.reject(new Error('Não há conflito pendente.'));
      var c = conflict, current = localState();
      if (choice === 'remote') {
        if (!same(current, c.localState)) return Promise.reject(new Error('O andamento local mudou; escolha novamente.'));
        if (typeof o.replaceState !== 'function') return Promise.reject(new Error('Restauração local indisponível.'));
        var g = generation;
        return guardedReplaceState(c.remoteState, g).then(function (result) { if (result.stale) return result; conflict = null; return { choice: 'remote' }; });
      }
      if (choice !== 'local') return Promise.reject(new Error('Escolha local ou remoto.'));
      return enqueue(function () { return saveSnapshot(localState(), c.remoteRevision).then(function (result) { conflict = null; return { choice: 'local', revision: result.revision }; }); });
    }
    var target = o.eventTarget || (typeof window !== 'undefined' ? window : null);
    if (target && target.addEventListener) target.addEventListener('euplus:learning-change', onLearningChange);
    function close() {
      if (closed) return;
      closed = true; optOut();
      if (target && target.removeEventListener) target.removeEventListener('euplus:learning-change', onLearningChange);
      if (client && typeof client.dispose === 'function') client.dispose();
    }
    return { isOptedIn: function () { return optedIn; }, optIn: optIn, setIdentity: setIdentity, optOut: optOut, syncAll: fullSync, flushAutosave: flushAutosave, resolveConflict: resolveConflict, close: close };
  }
  function mount(options) {
    var o = options || {}, root = o.root, client = o.client || null, coordinator = createCoordinator(o);
    if (!root || typeof root.appendChild !== 'function') throw new Error('root é obrigatório.');
    root.innerHTML = '';
    var doc = root.ownerDocument, panel = doc.createElement('section');
    panel.className = 'euplus-sync-panel euplus-access-panel'; panel.setAttribute('aria-labelledby', 'euplus-sync-title');
    panel.innerHTML = '<div class="euplus-sync-head"><div><p class="euplus-eyebrow">EU+ · acesso aberto</p><h2 id="euplus-sync-title"></h2></div><span data-badge hidden></span></div>' +
      '<p class="euplus-lead">Você pode estudar sem cadastro. O cadastro é opcional; para salvar progresso na conta, é preciso dar consentimento explícito, também opcional.</p>' +
      '<p class="euplus-help">Código de registro é usado somente ao criar a conta; login usa um código separado enviado por e-mail.</p>' +
      '<div data-entry><form data-register><h3>Criar cadastro opcional</h3><label>Primeiro nome<input name="firstName" required maxlength="60"></label><label>Cargo atual<input name="currentRole" required maxlength="120"></label><label>Cargo desejado<input name="desiredRole" required maxlength="120"></label><label>E-mail<input name="email" type="email" required maxlength="254"></label><label>Código de registro<input name="code" inputmode="numeric" maxlength="6"><span data-registration-stage>Etapa 2: valide o código recebido antes de criar a conta.</span></label><label>WhatsApp <span>(opcional)</span><input name="whatsapp" maxlength="30"></label><fieldset class="euplus-consent-group"><legend>Escolhas opcionais de consentimento</legend><label class="euplus-consent-check"><input type="checkbox" name="saveProgress"><span>Quero salvar meu progresso na conta (opcional).</span></label><label class="euplus-consent-check"><input type="checkbox" name="certificateConsent"><span>Quero aceitar expressamente os <a href="https://ails.eumaisempresa.com.br/privacidade/" target="_blank" rel="noopener">termos para emissão de certificado</a> e <a href="https://ails.eumaisempresa.com.br/privacidade/" target="_blank" rel="noopener">política de privacidade AILs</a> (opcional e separado).</span></label><label class="euplus-consent-check"><input type="checkbox" name="certificateDisplayConsent"><span>Quero autorizar a exibição pública do certificado (opcional e independente).</span></label><label class="euplus-consent-check"><input type="checkbox" name="newsConsent"><span>Quero receber novidades (opcional e separado).</span></label><p class="euplus-help">Estudo, Books, quizzes e progresso não são requisitos para criar a conta nem para o certificado. O consentimento dos termos para emissão de certificado (opcional e separado) é uma escolha independente; a emissão exige cadastro, aceite explícito dos termos e prova final oficial aprovada com pelo menos 70%.</p></fieldset><div class="euplus-form-actions"><button type="button" data-action="request-registration-code" disabled>Etapa 1: enviar código de cadastro</button><button type="submit" class="euplus-primary">Etapa 3: criar cadastro</button></div></form><form data-login hidden><h3>Entrar</h3><label>E-mail<input name="email" type="email" required maxlength="254"></label><label>Código de login<input name="code" inputmode="numeric" maxlength="6"></label><div class="euplus-form-actions"><button type="button" data-action="request-login-code">Solicitar código de login</button><button type="submit" class="euplus-primary">Entrar</button></div></form><div class="euplus-form-actions"><button type="button" data-action="show-login">Já tenho cadastro</button></div></div>' +
      '<div data-account hidden><strong data-account-label></strong><label class="euplus-consent-check"><input type="checkbox" data-save-progress><span>Salvar andamento nesta conta.</span></label><label class="euplus-consent-check"><input type="checkbox" data-news><span>Receber novidades por e-mail (opcional).</span></label><button type="button" data-action="save-preferences">Salvar preferências</button><div data-certificate-consents><strong>Consentimentos do certificado</strong><p class="euplus-help">O estado abaixo só será confirmado depois de uma ação sua e da resposta do serviço. O gate de emissão desta versão não altera estes controles.</p><div class="euplus-certificate-choice"><span>Emissão do certificado</span><p data-certificate-issue-status role="status">Estado não consultado; nenhuma escolha foi inferida.</p><p class="euplus-help">Marcar a caixa não salva nada; depois de marcar, clique em “Aceitar emissão”.</p><label class="euplus-consent-check"><input type="checkbox" data-certificate-issue><span>Minha escolha explícita: aceitar emissão conforme os <a href="https://ails.eumaisempresa.com.br/privacidade/" target="_blank" rel="noopener">termos e a política AILs</a>.</span></label><div class="euplus-form-actions"><button type="button" data-action="accept-certificate-consent">Aceitar emissão</button><button type="button" data-action="revoke-certificate-consent">Revogar emissão</button></div></div><div class="euplus-certificate-choice"><span>Exibição pública do certificado</span><p data-certificate-display-status role="status">Estado não consultado; nenhuma escolha foi inferida.</p><p class="euplus-help">Marcar a caixa não salva nada; depois de marcar, clique em “Aceitar exibição pública”.</p><label class="euplus-consent-check"><input type="checkbox" data-certificate-display><span>Minha escolha explícita: autorizar exibição pública conforme a <a href="https://ails.eumaisempresa.com.br/privacidade/" target="_blank" rel="noopener">política AILs</a>.</span></label><div class="euplus-form-actions"><button type="button" data-action="accept-certificate-display-consent">Aceitar exibição pública</button><button type="button" data-action="revoke-certificate-display-consent">Revogar exibição pública</button></div></div><p data-certificate-consent-status class="euplus-status" role="status"></p><button type="button" data-action="retry-certificate-consent" hidden>Repetir aceite de emissão</button><button type="button" data-action="retry-certificate-display-consent" hidden>Repetir autorização de exibição pública</button></div><button type="button" data-action="logout">Sair da conta</button></div>' +
      '<div class="euplus-conflict" hidden><strong>Há versões diferentes do andamento.</strong><p>Nenhuma foi sobrescrita; escolha qual manter.</p><button type="button" data-action="keep-local">Manter este dispositivo</button><button type="button" data-action="keep-remote">Usar a conta</button></div><div class="euplus-status" data-status role="status" aria-live="polite"></div>';
    root.appendChild(panel);
    panel.querySelector('#euplus-sync-title').textContent = text(o.title || 'Cadastro e andamento opcional', 120);
    var entry=panel.querySelector('[data-entry]'), reg=panel.querySelector('[data-register]'), login=panel.querySelector('[data-login]'), account=panel.querySelector('[data-account]'), status=panel.querySelector('[data-status]'), conflictBox=panel.querySelector('.euplus-conflict'), certificateBox=panel.querySelector('[data-certificate-consents]'), certificateStatus=panel.querySelector('[data-certificate-consent-status]'), certificateIssueStatus=panel.querySelector('[data-certificate-issue-status]'), certificateDisplayStatus=panel.querySelector('[data-certificate-display-status]'), certificateIssueInput=panel.querySelector('[data-certificate-issue]'), certificateDisplayInput=panel.querySelector('[data-certificate-display]'), retryCertificate=panel.querySelector('[data-action=retry-certificate-consent]'), retryCertificateDisplay=panel.querySelector('[data-action=retry-certificate-display-consent]'), generation=0, destroyed=false, activeIdentity='', registrationRequestedEmail='', loginRequestedEmail='', pendingCertificateConsents={ issue: false, display: false }, certificateConsentResults={ issue: 'not-requested', display: 'not-requested' }, accountCertificateResults={ issue: 'unknown', display: 'unknown' }, certificateMutationGeneration=0, preferenceMutationGeneration=0;
    function say(m, err){ status.textContent=escapeText(m); status.className='euplus-status'+(err?' is-error':''); }
    function lockPreferenceControls(locked){ var saveInput=panel.querySelector('[data-save-progress]'), newsInput=panel.querySelector('[data-news]'), saveButton=panel.querySelector('[data-action=save-preferences]'); saveInput.disabled=locked; newsInput.disabled=locked; saveButton.disabled=locked; }
    function certificateResultIsValid(kind, result, expected) { var r=obj(result); return r.saved === true && (kind === 'issue' ? (r.certificateConsent === expected && r.certificateIssueConsent === expected) : r.certificateDisplayConsent === expected); }
    function renderCertificateConsentStatus() { var issue=certificateConsentResults.issue, display=certificateConsentResults.display, requested=pendingCertificateConsents.issue || pendingCertificateConsents.display; certificateBox.hidden=false; retryCertificate.hidden=issue !== 'failed'; retryCertificateDisplay.hidden=display !== 'failed'; var labels=[]; labels.push(pendingCertificateConsents.issue ? (issue === 'confirmed' ? 'Emissão: confirmado pelo serviço.' : issue === 'failed' ? 'Emissão: falhou; repita somente esta chamada.' : 'Emissão: aguardando confirmação do serviço.') : 'Emissão: não solicitada nesta operação.'); labels.push(pendingCertificateConsents.display ? (display === 'confirmed' ? 'Exibição pública: confirmado pelo serviço.' : display === 'failed' ? 'Exibição pública: falhou; repita somente esta chamada.' : 'Exibição pública: aguardando confirmação do serviço.') : 'Exibição pública: não solicitada nesta operação.'); certificateStatus.textContent=labels.join(' '); certificateIssueStatus.textContent=accountCertificateResults.issue === 'confirmed' ? 'Aceite de emissão confirmado pelo serviço.' : accountCertificateResults.issue === 'revoked' ? 'Consentimento de emissão revogado pelo serviço.' : accountCertificateResults.issue === 'failed' ? 'Não foi possível confirmar esta alteração; tente novamente.' : 'Estado não consultado; nenhuma escolha foi inferida.'; certificateDisplayStatus.textContent=accountCertificateResults.display === 'confirmed' ? 'Autorização de exibição confirmada pelo serviço.' : accountCertificateResults.display === 'revoked' ? 'Autorização de exibição revogada pelo serviço.' : accountCertificateResults.display === 'failed' ? 'Não foi possível confirmar esta alteração; tente novamente.' : 'Estado não consultado; nenhuma escolha foi inferida.'; }
    function persistCertificateConsent(kind) { if(!pendingCertificateConsents[kind] || certificateConsentResults[kind] === 'confirmed') return Promise.resolve(); certificateConsentResults[kind]='pending'; renderCertificateConsentStatus(); var method=kind === 'issue' ? 'setCertificateConsent' : 'setCertificateDisplayConsent'; return Promise.resolve().then(function(){ if(!client || typeof client[method] !== 'function') throw new Error('Contrato de certificado não disponível.'); return client[method](true); }).then(function(result){ if(!certificateResultIsValid(kind,result,true)) throw new Error('O serviço não confirmou saved=true e o consentimento escolhido.'); certificateConsentResults[kind]='confirmed'; renderCertificateConsentStatus(); }).catch(function(error){ certificateConsentResults[kind]='failed'; renderCertificateConsentStatus(); throw error; }); }
    function processCertificateConsents() { renderCertificateConsentStatus(); var tasks=[]; if(pendingCertificateConsents.issue) tasks.push(persistCertificateConsent('issue')); if(pendingCertificateConsents.display) tasks.push(persistCertificateConsent('display')); return Promise.allSettled(tasks); }
    function changeAccountCertificateConsent(kind, expected) {
      var method=kind === 'issue' ? 'setCertificateConsent' : 'setCertificateDisplayConsent', input=kind === 'issue' ? certificateIssueInput : certificateDisplayInput, resultKey=kind === 'issue' ? 'issue' : 'display', requestGeneration=++certificateMutationGeneration, requestIdentity=activeIdentity;
      accountCertificateResults[resultKey]='pending'; renderCertificateConsentStatus();
      return Promise.resolve().then(function(){ if(!client || typeof client[method] !== 'function') throw new Error('Contrato de certificado não disponível.'); return client[method](expected); }).then(function(result){
        if(requestGeneration !== certificateMutationGeneration || requestIdentity !== activeIdentity || account.hidden) return { stale: true };
        if(!certificateResultIsValid(kind,result,expected)) throw new Error('O serviço não confirmou saved=true e a escolha solicitada.');
        input.checked=expected; accountCertificateResults[resultKey]=expected ? 'confirmed' : 'revoked'; renderCertificateConsentStatus(); announceCertificateConsent(resultKey, expected);
        say(expected ? (kind === 'issue' ? 'Aceite de emissão confirmado pelo serviço.' : 'Autorização de exibição confirmada pelo serviço.') : (kind === 'issue' ? 'Consentimento de emissão revogado pelo serviço.' : 'Autorização de exibição revogada pelo serviço.'));
        return { confirmed: true };
      }).catch(function(error){
        if(requestGeneration !== certificateMutationGeneration || requestIdentity !== activeIdentity || account.hidden) return { stale: true };
        accountCertificateResults[resultKey]='failed'; renderCertificateConsentStatus(); say('Alteração não confirmada: '+errorText(error),true); return { failed: true };
      });
    }
    function announceMode(mode, identity, isNewAccount) {
      var target = o.eventTarget || (root && root.document && root.document.defaultView) || (typeof window !== 'undefined' ? window : null);
      if (!target || typeof target.dispatchEvent !== 'function') return;
      var detail = { mode: mode, frontId: text(o.frontId, 40) };
      if (identity) detail.identityKey = identity;
      if (isNewAccount === true) detail.isNewAccount = true;
      var CustomEventCtor = target.CustomEvent || (target.ownerDocument && target.ownerDocument.defaultView && target.ownerDocument.defaultView.CustomEvent);
      if (typeof CustomEventCtor === 'function') target.dispatchEvent(new CustomEventCtor('euplus:access-mode-changed', { detail: detail }));
    }
    function announceSaveConsent(saveProgressConsent, newsConsent) {
      var target = o.eventTarget || (root && root.document && root.document.defaultView) || (typeof window !== 'undefined' ? window : null);
      if (!target || typeof target.dispatchEvent !== 'function') return;
      var CustomEventCtor = target.CustomEvent || (target.ownerDocument && target.ownerDocument.defaultView && target.ownerDocument.defaultView.CustomEvent);
      if (typeof CustomEventCtor === 'function') target.dispatchEvent(new CustomEventCtor('euplus:account-consent-changed', { detail: { frontId: text(o.frontId, 40), saveProgressConsent: saveProgressConsent === true, newsConsent: newsConsent === true, identityKey: activeIdentity } }));
    }
    function announceCertificateConsent(kind, confirmed) {
      var target = o.eventTarget || (root && root.document && root.document.defaultView) || (typeof window !== 'undefined' ? window : null);
      if (!target || typeof target.dispatchEvent !== 'function') return;
      var CustomEventCtor = target.CustomEvent || (target.ownerDocument && target.ownerDocument.defaultView && target.ownerDocument.defaultView.CustomEvent);
      if (typeof CustomEventCtor === 'function') target.dispatchEvent(new CustomEventCtor('euplus:certificate-consent-changed', { detail: { frontId: text(o.frontId, 40), kind: kind, confirmed: confirmed === true, identityKey: activeIdentity } }));
    }
    function enabled(){ return !!(client && client.isEnabled); }
    function identityOf(r){ var a=obj(r); return text(a.accountId||a.accountEmail||a.email||(client&&client.getSessionToken&&client.getSessionToken()),4096); }
    function activate(r, isNew){ var a=obj(r), state=obj(a.state), id=identityOf(r); if(!id){say('A conta foi retornada sem identidade verificável.',true);return;} preferenceMutationGeneration++; lockPreferenceControls(false); certificateMutationGeneration++; if(!isNew){ pendingCertificateConsents={issue:false,display:false}; certificateConsentResults={issue:'not-requested',display:'not-requested'}; accountCertificateResults={issue:'unknown',display:'unknown'}; certificateIssueInput.checked=false; certificateDisplayInput.checked=false; } generation++; activeIdentity=id; var g=generation; account.hidden=false; entry.hidden=true; panel.querySelector('[data-badge]').hidden=false; panel.querySelector('[data-badge]').textContent='Conta ativa'; panel.querySelector('[data-account-label]').textContent='Conta ativa: '+(state.email||a.email||id); panel.querySelector('[data-save-progress]').checked=state.saveProgressConsent===true; panel.querySelector('[data-news]').checked=state.newsConsent===true; renderCertificateConsentStatus(); announceMode('account', id, isNew); processCertificateConsents().then(function(results){if(g!==generation||destroyed)return;if(results.some(function(x){return x.status==='rejected';}))say('Cadastro criado; consentimento(s) de certificado não confirmado(s). Repita somente a chamada falhada.',true);}); if(state.saveProgressConsent!==true){ coordinator.optOut(); if(!pendingCertificateConsents.issue&&!pendingCertificateConsents.display)say(isNew?'Cadastro criado. O andamento não será sincronizado sem seu consentimento explícito.':'Cadastro ativo. O andamento não será sincronizado sem seu consentimento explícito.'); return; } coordinator.setIdentity(id); say(isNew?'Cadastro criado; verificando sincronização…':'Login concluído; verificando andamento…'); coordinator.syncAll().then(function(x){if(g!==generation||destroyed)return;if(x&&x.saved)say(isNew?'Cadastro criado e andamento sincronizado.':'Andamento restaurado e sincronizado.');}).catch(function(e){if(g===generation&&!destroyed){if(e&&e.conflict&&e.reloaded){conflictBox.hidden=true;say('Conflito de revisão; andamento seguro recarregado. Nenhuma alteração foi sobrescrita.',true);}else if(e&&e.conflict){conflictBox.hidden=false;say('Há versões diferentes. Escolha qual manter.',true);}else say('Conta ativa; sincronização não confirmada: '+errorText(e),true);}}); }
    function requestRegistration(){ var email=text(reg.elements.email.value,254).toLowerCase(); if(!validEmail(email))return say('Confira o endereço de e-mail.',true); if(!enabled())return say('Cadastro não está disponível nesta versão.',true); say('Enviando código de cadastro…'); client.requestRegistrationCode(email).then(function(){registrationRequestedEmail=email;reg.elements.code.disabled=false; reg.querySelector('[data-registration-stage]').textContent='Etapa 2: código enviado; valide-o e depois crie o cadastro.'; say('Código enviado. Ele será consumido somente ao criar a conta.');}).catch(function(e){registrationRequestedEmail='';say('Não foi possível enviar o código: '+errorText(e),true);}); }
    function requestLogin(){ var email=text(login.elements.email.value,254).toLowerCase(); if(!validEmail(email))return say('Confira o endereço de e-mail.',true); if(!enabled())return say('Login não está disponível nesta versão.',true); say('Enviando código de login…'); client.requestEmailCode(email).then(function(){loginRequestedEmail=email;say('Código de login enviado.');}).catch(function(e){loginRequestedEmail='';say('Não foi possível enviar o código: '+errorText(e),true);}); }
    panel.querySelector('[data-action=show-login]').onclick=function(){reg.hidden=true;login.hidden=false;};
    panel.querySelector('[data-action=request-registration-code]').onclick=requestRegistration; panel.querySelector('[data-action=request-login-code]').onclick=requestLogin;
    function refreshRegistrationActions(){ var email=text(reg.elements.email.value,254).toLowerCase(); var request=panel.querySelector('[data-action=request-registration-code]'); if(request) request.disabled=!validEmail(email); }
    reg.elements.email.addEventListener('input', function(){ if(registrationRequestedEmail!==text(reg.elements.email.value,254).toLowerCase()) registrationRequestedEmail=''; refreshRegistrationActions(); }); refreshRegistrationActions();
    reg.onsubmit=function(e){e.preventDefault();var email=text(reg.elements.email.value,254).toLowerCase(),profile=sanitizeProfile({firstName:reg.elements.firstName.value,currentRole:reg.elements.currentRole.value,desiredRole:reg.elements.desiredRole.value,email,whatsapp:reg.elements.whatsapp.value});if(!validProfile(profile))return say('Preencha nome, cargos e e-mail.',true);var code=text(reg.elements.code.value,12).replace(/\s/g,'');if(registrationRequestedEmail!==email)return say('Solicite novamente o código para este e-mail.',true);if(!/^\d{6}$/.test(code))return say('Informe o código de registro de 6 dígitos.',true);pendingCertificateConsents={issue:reg.elements.certificateConsent.checked===true,display:reg.elements.certificateDisplayConsent.checked===true};certificateConsentResults={issue:pendingCertificateConsents.issue?'pending':'not-requested',display:pendingCertificateConsents.display?'pending':'not-requested'};say('Criando cadastro…');client.registerAccount(email,code,profile,reg.elements.saveProgress.checked,reg.elements.newsConsent.checked).then(function(r){activate(r,true);}).catch(function(e){pendingCertificateConsents={issue:false,display:false};certificateConsentResults={issue:'not-requested',display:'not-requested'};say('Não foi possível concluir o cadastro: '+errorText(e),true);});};
    login.onsubmit=function(e){e.preventDefault();var email=text(login.elements.email.value,254).toLowerCase(),code=text(login.elements.code.value,12).replace(/\s/g,'');if(loginRequestedEmail!==email)return say('Solicite novamente o código de login para este e-mail.',true);if(!validEmail(email)||!/^(\d{6})$/.test(code))return say('Informe e-mail e código de login de 6 dígitos.',true);say('Validando login…');client.confirmEmailCode(email,code).then(function(r){activate(r,false);}).catch(function(e){say('Não foi possível entrar: '+errorText(e),true);});};
    panel.querySelector('[data-action=retry-certificate-consent]').onclick=function(){persistCertificateConsent('issue').catch(function(e){say('Aceite de emissão não confirmado: '+errorText(e),true);});}; panel.querySelector('[data-action=retry-certificate-display-consent]').onclick=function(){persistCertificateConsent('display').catch(function(e){say('Autorização de exibição não confirmada: '+errorText(e),true);});}; panel.querySelector('[data-action=accept-certificate-consent]').onclick=function(){changeAccountCertificateConsent('issue',true);}; panel.querySelector('[data-action=revoke-certificate-consent]').onclick=function(){changeAccountCertificateConsent('issue',false);}; panel.querySelector('[data-action=accept-certificate-display-consent]').onclick=function(){changeAccountCertificateConsent('display',true);}; panel.querySelector('[data-action=revoke-certificate-display-consent]').onclick=function(){changeAccountCertificateConsent('display',false);};
    panel.querySelector('[data-action=save-preferences]').onclick=function(){if(panel.querySelector('[data-action=save-preferences]').disabled)return;var save=panel.querySelector('[data-save-progress]').checked,news=panel.querySelector('[data-news]').checked,requestGeneration=generation,requestIdentity=activeIdentity,requestId=++preferenceMutationGeneration;function current(){return !destroyed&&!account.hidden&&generation===requestGeneration&&activeIdentity===requestIdentity&&preferenceMutationGeneration===requestId;}function finish(){if(current())lockPreferenceControls(false);}lockPreferenceControls(true);say('Salvando preferências…');client.setConsentPreferences(save,news).then(function(r){if(!current())return {stale:true};if(!r||r.saved!==true||r.saveProgressConsent!==save||r.newsConsent!==news)throw new Error('O serviço não confirmou as preferências escolhidas.');if(save){coordinator.setIdentity(requestIdentity);announceSaveConsent(save,news);return coordinator.syncAll().then(function(){if(current())say('Preferências salvas e andamento sincronizado.');}).catch(function(e){if(current())say('Preferências salvas; sincronização não confirmada: '+errorText(e),true);}).then(function(result){finish();return result;});}coordinator.optOut();announceSaveConsent(save,news);say('Preferência salva. O andamento não será sincronizado.');finish();return {saved:true};}).catch(function(e){if(current()){say('Preferências não salvas: '+errorText(e),true);finish();}});};
    panel.querySelector('[data-action=logout]').onclick=function(){generation++; preferenceMutationGeneration++; lockPreferenceControls(false); activeIdentity=''; registrationRequestedEmail=''; loginRequestedEmail=''; certificateMutationGeneration++; pendingCertificateConsents={issue:false,display:false};certificateConsentResults={issue:'not-requested',display:'not-requested'};renderCertificateConsentStatus();coordinator.optOut();if(client.clearSession)client.clearSession();announceMode('public');account.hidden=true;entry.hidden=false;reg.hidden=false;login.hidden=true;panel.querySelector('[data-badge]').hidden=true;say('Você saiu da conta.');};
    panel.querySelector('[data-action=keep-local]').onclick=function(){coordinator.resolveConflict('local').then(function(){conflictBox.hidden=true;say('Andamento deste dispositivo salvo na conta.');}).catch(function(e){say('Não foi possível salvar: '+errorText(e),true);});}; panel.querySelector('[data-action=keep-remote]').onclick=function(){coordinator.resolveConflict('remote').then(function(){conflictBox.hidden=true;say('Andamento da conta aplicado.');}).catch(function(e){say('Não foi possível aplicar: '+errorText(e),true);});};
    o.onSaved=function(r){if(r&&r.saved&&coordinator.isOptedIn()){say(r.restored?'Andamento recuperado da conta.':'Andamento salvo na conta.');var target=o.eventTarget||(root&&root.document&&root.document.defaultView)||(typeof window!=='undefined'?window:null),CustomEventCtor=target&&(target.CustomEvent||(target.ownerDocument&&target.ownerDocument.defaultView&&target.ownerDocument.defaultView.CustomEvent));if(target&&typeof target.dispatchEvent==='function'&&typeof CustomEventCtor==='function')target.dispatchEvent(new CustomEventCtor('euplus:account-save-confirmed',{detail:{frontId:text(o.frontId,40),saved:true,saveProgressConsent:true,identityKey:activeIdentity,restored:r.restored===true}}));}};
    return {coordinator:coordinator,panel:panel,destroy:function(){if(destroyed)return;destroyed=true;generation++;coordinator.close();panel.remove();}};
  }
  return { confirmReceivedCode: function(client,email,code,accountLogin){ return accountLogin ? client.confirmEmailCode(email,code) : Promise.reject(new Error('Código de acesso temporário não é suportado.')); }, FRONTS: FRONTS, LEGACY_SESSION_KEY: LEGACY_SESSION_KEY, ACCESS_KEY_PREFIX: ACCESS_KEY_PREFIX, courseId: courseId, sanitizeProfile: sanitizeProfile, validProfile: validProfile, hasGenuineLearningState: hasGenuineLearningState, mergeRemoteFlags: mergeRemoteFlags, accessStore: accessStore, createCoordinator: createCoordinator, mount: mount };
});
