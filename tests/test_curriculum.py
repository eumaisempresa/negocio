import json
import unittest
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


class CurriculumTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads((DATA / "cursos.json").read_text(encoding="utf-8"))
        cls.by_id = {course["course_id"]: course for course in cls.manifest}

    def module(self, course_id, number):
        course = self.by_id[course_id]
        path = DATA / course["module_files"][number - 1]
        return json.loads(path.read_text(encoding="utf-8"))

    def test_ten_courses_seven_modules_each_and_estimated_workload(self):
        self.assertEqual(len(self.manifest), 10)
        self.assertEqual([course["course_id"] for course in self.manifest], [f"curso-{i:02d}" for i in range(1, 11)])
        for course in self.manifest:
            with self.subTest(course=course["course_id"]):
                self.assertEqual(len(course["module_files"]), 7)
                self.assertIn("final_assessment", course)
                self.assertGreater(course["estimated_workload_hours"], 0)
                self.assertEqual(course["estimated_workload_hours"], 7)

    def test_module_files_have_book_prompts_and_valid_quizzes(self):
        for course in self.manifest:
            for number, relative_path in enumerate(course["module_files"], start=1):
                with self.subTest(course=course["course_id"], module=number):
                    self.assertEqual(relative_path, f"cursos/{course['course_id']}/modulo-{number:02d}.json")
                    path = DATA / relative_path
                    self.assertTrue(path.is_file(), str(path))
                    module = json.loads(path.read_text(encoding="utf-8"))
                    self.assertEqual(module["number"], number)
                    for field in ("title", "outcome", "lesson", "activity", "book_prompt"):
                        self.assertTrue(module[field].strip(), f"{field} vazio")
                    quiz = module["quiz"]
                    self.assertTrue(quiz["question"].strip())
                    self.assertEqual(len(quiz["options"]), 4)
                    self.assertEqual(len(set(quiz["options"])), 4)
                    self.assertTrue(all(option.strip() for option in quiz["options"]))
                    self.assertIn(quiz["answer_index"], range(4))
                    self.assertTrue(quiz["explanation"].strip())

    def test_correct_answers_are_not_visibly_longer_than_distractors(self):
        for course in self.manifest:
            for number in range(1, 8):
                quiz = self.module(course["course_id"], number)["quiz"]
                lengths = [len(option.strip()) for option in quiz["options"]]
                correct = lengths[quiz["answer_index"]]
                longest_distractor = max(length for index, length in enumerate(lengths) if index != quiz["answer_index"])
                with self.subTest(course=course["course_id"], module=number):
                    self.assertLessEqual(correct, longest_distractor * 1.2)

    def test_module_one_remains_distinct_for_each_course(self):
        first_modules = [self.module(course["course_id"], 1) for course in self.manifest]
        self.assertEqual(len({module["title"] for module in first_modules}), 10)
        self.assertEqual(len({module["lesson"] for module in first_modules}), 10)

    def test_sensitive_modules_have_official_clickable_references(self):
        expected_urls = {
            ("curso-06", 2): ["sp.loja.sebrae.com.br/como-controlar-o-fluxo-de-caixa"],
            ("curso-06", 5): ["www.bcb.gov.br/content/cidadaniafinanceira/"],
            ("curso-09", 6): ["gov.br/anpd/", "www.planalto.gov.br/ccivil_03/"],
            ("curso-09", 7): ["gov.br/anpd/", "www.planalto.gov.br/ccivil_03/"],
            ("curso-10", 4): ["gov.br/empresas-e-negocios/", "gov.br/receitafederal/"],
        }
        for (course_id, number), required_fragments in expected_urls.items():
            module = self.module(course_id, number)
            references = module.get("references", [])
            urls = [item["url"] for item in references]
            with self.subTest(course=course_id, module=number):
                self.assertTrue(references)
                self.assertTrue(all(item["label"].strip() and item["description"].strip() for item in references))
                self.assertTrue(all(urlparse(url).scheme == "https" for url in urls))
                for fragment in required_fragments:
                    self.assertTrue(any(fragment in url for url in urls), fragment)

    def test_every_course_has_three_criteria_for_applied_assessment(self):
        for course in self.manifest:
            with self.subTest(course=course["course_id"]):
                assessment = course["final_assessment"]
                for field in ("title", "challenge", "deliverable"):
                    self.assertTrue(assessment[field].strip())
                self.assertEqual(len(assessment["rubric"]), 3)
                self.assertTrue(all(item.strip() for item in assessment["rubric"]))

    def test_curso_10_mini_prova_allows_equivalent_without_book(self):
        source = json.loads((DATA / "cursos-completos" / "governanca-riscos-e-crescimento.json").read_text(encoding="utf-8"))
        source_challenge = source["final_assessment"]["challenge"]
        manifest_challenge = self.by_id["curso-10"]["final_assessment"]["challenge"]
        for challenge in (source_challenge, manifest_challenge):
            with self.subTest(challenge=challenge):
                self.assertIn("Book é opcional", challenge)
                self.assertIn("não é requisito", challenge)
                self.assertIn("alternativamente, organize em meio livre", challenge)
                self.assertNotIn("Use os sete registros do Book", challenge)
        progress = (ROOT / "progress.js").read_text(encoding="utf-8")
        self.assertIn("Books acompanham o estudo, mas não", progress)
        self.assertIn("complete: modules.length > 0 && assessment", progress)

    def test_portal_preserves_local_progress_and_certificate_preparation_flow(self):
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        index = (ROOT / "index.html").read_text(encoding="utf-8")
        progress = (ROOT / "progress.js").read_text(encoding="utf-8")
        self.assertIn("euplus.negocio.progress.v1", app)
        self.assertIn("localStorage", app)
        self.assertIn("module.quiz.options", app)
        self.assertIn("final_assessment.rubric", app)
        self.assertIn("window.print()", app)
        self.assertIn("Li e concordo com", app)
        self.assertIn("serviço de validação precisa ser ativado", app)
        self.assertNotIn("savedCertificate?.prepared", app)
        self.assertIn("href=\"#volume\"", index)
        self.assertIn("https://www.eumaisempresa.com.br", index)
        for front in ("empreender", "negocio", "gestor", "vida", "missao"):
            self.assertIn(f"https://trilhas.eumaisempresa.com.br/{front}/", index)
        self.assertIn("Responsável pela formação: Bruno Vieira", index)
        self.assertIn("CRA-ES 28692", index)
        self.assertNotIn("EU+ Empresa ·", index)
        self.assertNotIn("CRA: ______", index)
        self.assertIn("progress.js", index)
        self.assertIn("BOOK_MIN_CHARS = 80", progress)
        self.assertIn("ASSESSMENT_MIN_CHARS = 150", progress)
        self.assertIn("ASSESSMENT_JUSTIFICATION_MIN_CHARS = 80", progress)
        self.assertIn("euplus.negocio.progress.v1", app)
        self.assertIn("Solicitação de certificado", app)
        self.assertIn("Nome completo impresso", app)
        self.assertNotIn("google.script.run", app)
        self.assertNotIn("EMPREENDER", app)

    def test_pages_workflow_runs_tests_before_deploy(self):
        workflow = (ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
        self.assertIn("python3 -m unittest discover -s tests -v", workflow)
        self.assertIn("actions/setup-node@v4", workflow)
        self.assertIn("jsdom@22.1.0", workflow)
        self.assertIn("node --test tests/*.js", workflow)
        self.assertIn("find . -type f -name '*.js'", workflow)
        self.assertIn("git diff --check", workflow)
        self.assertIn("needs: test", workflow)
        self.assertIn("actions/deploy-pages@v4", workflow)


if __name__ == "__main__":
    unittest.main()
