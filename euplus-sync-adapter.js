/* EU+ access adapter: cadastro público opcional; sincronização somente com consentimento explícito. */
(function (root) {
  'use strict';
  var script = document.currentScript, frontId = script && script.dataset.frontId, rootNode = document.getElementById('euplus-sync-root');
  var enabled = root.EUPlusMF_STAGING_ENABLED === true;
  var certificateEnabled = root.EUPlusMF_CERTIFICATE_ENABLED === true;
  function mount() {
    if (!rootNode || rootNode.dataset.mounted === 'true') return;
    if (!enabled) {
      rootNode.dataset.mounted = 'true';
      rootNode.innerHTML = '<section class="euplus-sync-panel euplus-access-panel" aria-labelledby="euplus-sync-title"><p class="euplus-eyebrow">EU+ · acesso aberto</p><h2 id="euplus-sync-title">Cadastro opcional</h2><p>O conteúdo está aberto sem código por e-mail e sem passe de 60 dias. Seu progresso ainda não está sendo salvo na sua conta. Se fechar ou recarregar esta página, as respostas podem se perder.</p><p>Salvar progresso e trabalhos em conta dependerá de cadastro opcional com consentimento explícito quando a integração estiver disponível; atualizações e novidades exigem opt-in separado.</p></section>';
      return;
    }
    if (!root.EUPlusSyncUI || !root.EUPlusCourseClient || !root.EUPlusFrontStagingBridge) return;
    rootNode.dataset.mounted = 'true';
    var bridge = root.EUPlusFrontStagingBridge;
    var legacyRoot = document.getElementById('euplus-legacy-recovery');
    if (legacyRoot && root.EUPlusLegacyRecovery) root.EUPlusLegacyRecovery.mountLegacyRecovery({
      root: legacyRoot,
      frontId: frontId,
      storage: root.localStorage,
      eventTarget: root,
      getMode: function () { return { mode: bridge.getMode() }; },
      getState: function () { return bridge.getLearningState(); },
      replaceState: function (value, isCurrent) { return bridge.replaceLearningState(value, isCurrent); },
      normalizeLegacy: function (value) { return bridge.normalizeLegacy(value); }
    });
    var client = root.EUPlusCourseClient.createClient({ enabled: enabled, bridgeUrl: root.EUPlusMF_BRIDGE_URL, bridgeOrigin: root.EUPlusMF_BRIDGE_ORIGIN, frontId: frontId, consent: false, certificateEnabled: root.EUPlusMF_CERTIFICATE_ENABLED === true, knownCourses: (bridge.getCourses ? bridge.getCourses() : []) });
    if (root.location && root.location.origin === root.EUPlusMF_SITE_ORIGIN && typeof client.getFinalAvailabilityReadOnly === 'function') root.EUPlusFinalAvailabilityClient = Object.freeze({ getFinalAvailabilityReadOnly: function (courseId) { return client.getFinalAvailabilityReadOnly(courseId); } });
    if (typeof client.revokeCertificateDisplayByToken === 'function') root.EUPlusCertificateRevocationClient = { revokeCertificateDisplayByToken: function (token) { return client.revokeCertificateDisplayByToken(token); } };
    ['issueCourseCertificate'].forEach(function (method) {
      if (!certificateEnabled || typeof client[method] !== 'function') return;
      var issue = client[method];
      client[method] = function () {
        var issuanceIdentity = bridge.getAccountIdentity ? bridge.getAccountIdentity() : '';
        var courseId = arguments[0];
        return issue.apply(client, arguments).then(function (result) {
          if (root.EUPlusCertificateDelivery && typeof root.EUPlusCertificateDelivery.receiveIssueResult === 'function') root.EUPlusCertificateDelivery.receiveIssueResult(result, courseId, issuanceIdentity);
          return result;
        });
      };
    });
    // A UI só recebe esta referência em memória; nenhuma sessão ou tentativa é persistida localmente.
    root.EUPlusV23Client = client;
    var mounted = root.EUPlusSyncUI.mount({
      root: rootNode,
      client: client,
      frontId: frontId,
      title: 'Acesso e andamento · EU+ ' + frontId,
      getCourses: function () { return bridge.getCourses(); },
      getState: function () { return bridge.getLearningState(); },
      clearState: function () { return bridge.clearLearningState ? bridge.clearLearningState() : false; },
      replaceState: function (value, isCurrent) { return bridge.replaceLearningState(value, isCurrent); },
      getProgress: function (course) { return bridge.getProgress(course); },
      eventTarget: root
    });
    if (!enabled) {
      var status = mounted.panel.querySelector('[data-status]');
      if (status) status.textContent = root.location.origin === root.EUPlusMF_SITE_ORIGIN ? 'Acesso por código ainda não configurado nesta versão.' : 'Acesso por código disponível somente no domínio oficial EU+.';
    }
  }
  root.addEventListener('euplus:front-ready', mount, { once: true });
  mount();
})(window);
