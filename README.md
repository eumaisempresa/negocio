# EU+ Negócio

Portal responsivo da trilha de gestão, produtividade, estratégia e otimização de negócios em operação: **10 cursos × 7 módulos**. A trilha acompanha a rotina de empresas ativas e permanece distinta de EU+ Empreender, que trata de criação, estruturação e validação de projetos.

## O que inclui

Cada curso contém sete microaulas, atividades aplicadas, quizzes de quatro alternativas com explicações e um Book progressivo preenchível. Ao fim de cada curso, uma mini-prova aplicada propõe uma entrega concreta e autoavaliação por três critérios. O portal reúne os dez Books em um volume final que pode ser impresso ou salvo em PDF.

O conteúdo abre diretamente, sem código de e-mail e sem passe de 60 dias, inclusive em rotas diretas. O progresso é salvo apenas localmente neste navegador, usando uma chave própria (`euplus.negocio.progress.v1`); não há backend ativo e validado nesta cópia para cadastro, sincronização ou expurgo. A faixa superior permite baixar um backup JSON ou apagar os dados locais. Cadastro é opcional e só poderá afirmar salvamento remoto quando a integração for ativada e testada. Atualizações têm opt-in separado. O certificado exige cadastro, nome completo e consentimento explícito desmarcado por padrão, mas a emissão, impressão e exportação permanecem bloqueadas até que o serviço real de validação crie o registro permanente com nome, curso, data, código e status; a consulta pública deve mascarar o nome.

## Abrir localmente

Na pasta do projeto, inicie um servidor HTTP:

```bash
python3 -m http.server 8000
```

Abra `http://localhost:8000`. Como o portal carrega arquivos JSON com `fetch`, não o abra diretamente como arquivo `file://`.

## Estrutura e edição

- `index.html`, `styles.css`, `app.js`, `progress.js`: interface, navegação, progresso e regras de conclusão.
- `data/cursos-completos/<slug>.json`: fonte editorial consolidada dos dez cursos.
- `data/cursos.json`: manifesto, metadados e referências aos arquivos de módulo.
- `data/cursos/<curso-XX>/modulo-YY.json`: sete módulos de cada curso, consumidos pelo portal.
- `scripts/build_curriculum.py`: valida as fontes e recompila manifesto e 70 módulos.
- `tests/`: validação do conteúdo curricular, interface e regra de certificação.
- `referencias/contexto-euplus.md`: princípios e fontes institucionais consultadas.

Edite a fonte editorial, depois rode `python3 scripts/build_curriculum.py` antes de testar ou publicar. O gerador valida a estrutura e não cria conteúdo por conta própria.

## Validar

```bash
python3 scripts/build_curriculum.py
python3 -m unittest discover -s tests -v
node --test tests/test_progress.js
node --check app.js
```

## Publicação

O workflow em `.github/workflows/pages.yml` testa conteúdo e JavaScript antes de publicar no GitHub Pages. No repositório, a fonte de publicação do Pages deve estar definida como **GitHub Actions**. Os dados de progresso dos alunos permanecem em seus próprios navegadores.
