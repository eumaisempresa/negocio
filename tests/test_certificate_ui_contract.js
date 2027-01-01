const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const config = fs.readFileSync(path.join(ROOT, 'euplus-mf-config.js'), 'utf8');
const client = fs.readFileSync(path.join(ROOT, 'integrada/euplus-course-client.js'), 'utf8');

function certificateBlock() {
  const start = app.indexOf('function renderCertificate');
  const end = app.indexOf('\n  function renderVolume', start);
  assert.notEqual(start, -1, 'renderCertificate deve existir');
  assert.notEqual(end, -1, 'limite de renderCertificate deve existir');
  return app.slice(start, end);
}

test('certificado fica habilitado pela flag, mantendo wrappers V23 e guardas remotas', () => {
  assert.match(config, /EUPlusMF_CERTIFICATE_ENABLED\s*=\s*true/);
  for (const endpoint of ['startFinalAssessment', 'submitFinalAssessment', 'setCertificateConsent', 'setCertificateDisplayConsent', 'getCourseCertificationStatus']) {
    assert.match(client, new RegExp(`function ${endpoint}\\b`), `wrapper V23 ausente: ${endpoint}`);
  }
  assert.match(app, /não há contrato confirmado para persistir o aceite/);
  assert.match(app, /A emissão, impressão e exportação dependem da confirmação desses requisitos pelo serviço real/);
});

test('recusa de aceite impede solicitação antes de qualquer integração', () => {
  const block = certificateBlock();
  assert.match(block, /if \(!consent\.checked\)/);
  assert.match(block, /Aceite expressamente os termos e autorize/);
  assert.match(block, /show\.disabled = !certificateEnabled/);
  assert.match(block, /certificateEnabled = .*EUPlusMF_CERTIFICATE_ENABLED.*=== true/);
});

test('falha ou ausência de persistência não vira sucesso local', () => {
  const block = certificateBlock();
  assert.doesNotMatch(block, /persist\(/, 'a tela bloqueada não deve persistir consentimento localmente');
  assert.doesNotMatch(block, /issued\s*:\s*true|certificado remoto emitido|Emissão concluída/);
  assert.match(block, /não há contrato confirmado para persistir o aceite, validar a prova oficial/);
  assert.match(block, /esta versão não emite registros locais/);
});

test('consentimentos de emissão e exibição pública são separados; progresso não é requisito do certificado', () => {
  const block = certificateBlock();
  assert.match(block, /certificate-consent-\$\{course\.course_id\}/);
  assert.match(block, /certificate-public-consent-\$\{course\.course_id\}/);
  assert.doesNotMatch(block, /certificate-progress-consent/);
  assert.equal((app.match(/checked = false/g) || []).length >= 3, true);
  assert.match(app, /Aceito expressamente e autorizo o cadastro/);
  assert.match(app, /Exibição pública \(opcional e independente\)/);
  assert.match(app, /somente meu primeiro nome e a data de conclusão/);
  assert.match(app, /poderá ser revogada no serviço/);
  assert.match(app, /progresso não são enviados nem exigidos como requisito/);
});

test('dados remotos de emissão exigem data válida e token público só quando presente', () => {
  const block = certificateBlock();
  assert.match(app, /function exactCertificateIssueResponse\(result, printedName\)/);
  assert.match(app, /Number\.isFinite\(Date\.parse\(result\.issuedAt\)\)/);
  assert.match(block, /exactCertificateIssueResponse\(result, name\)/);
  assert.match(app, /token !== undefined && token !== null/);
  assert.match(block, /finalAssessment\.score > 100/);
});

test('elegibilidade depende de cadastro, consentimento persistido e prova oficial de pelo menos 70%', () => {
  const block = certificateBlock();
  assert.match(block, /cadastro, aceite explícito dos termos e autorização de emissão persistidos no serviço/);
  assert.match(block, /avaliação final oficial com pelo menos 70%/);
  assert.match(block, /resultado local da prova é apenas informativo e não cria elegibilidade/);
  assert.match(block, /quizzes, Book, atividades e progresso são opcionais/);
  assert.doesNotMatch(block, /progress\.complete/);
});

test('respostas genéricas ou manipuladas não são apresentadas como aprovação oficial', () => {
  const block = certificateBlock();
  assert.match(block, /Somente o serviço real pode confirmar/);
  assert.match(block, /Nenhuma aprovação remota foi confirmada|não cria elegibilidade|não há contrato confirmado/);
  assert.doesNotMatch(block, /Resultado local:.*aprovado/);
  assert.doesNotMatch(block, /status\.textContent\s*=\s*['"].*(emitido|aprovado).*['"]/);
});

test('a prova local não é apresentada como aprovação oficial', () => {
  assert.match(app, /resultado local da prova é apenas informativo e não cria elegibilidade/);
  assert.match(app, /avaliação final oficial aprovada/);
});

test('consentimentos de emissão e exibição serializam writes e convertem erros síncronos em rejeições tratadas', () => {
  const block = certificateBlock();
  assert.match(block, /let certificateWriteQueue = Promise\.resolve\(\)/);
  assert.match(block, /enqueueCertificateWrite\(\(\) => certificateClient\.setCertificateConsent\(requestedConsent\)\)/);
  assert.match(block, /enqueueCertificateWrite\(\(\) => certificateClient\.setCertificateDisplayConsent\(requestedDisplayConsent\)\)/);
  assert.match(block, /enqueueCertificateWrite\(\(\) => certificateClient\.setCertificateConsent\(requestedRevocation\)\)/);
  assert.match(block, /const requestedConsent = consent\.checked/);
  assert.match(block, /const requestedDisplayConsent = publicConsent\.checked/);
  assert.match(block, /Aceite de emissão não confirmado/);
  assert.match(block, /Escolha pública não confirmada/);
});
