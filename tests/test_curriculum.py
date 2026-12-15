import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


class CurriculumTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads((DATA / "cursos.json").read_text(encoding="utf-8"))

    def test_ten_courses_seven_modules_each(self):
        self.assertEqual(len(self.manifest), 10)
        self.assertEqual([course["course_id"] for course in self.manifest], [f"curso-{i:02d}" for i in range(1, 11)])
        for course in self.manifest:
            with self.subTest(course=course["course_id"]):
                self.assertEqual(len(course["module_files"]), 7)
                self.assertIn("final_assessment", course)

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
                    self.assertIn(quiz["answer_index"], range(4))
                    self.assertTrue(quiz["explanation"].strip())

    def test_every_course_has_three_criteria_for_applied_assessment(self):
        for course in self.manifest:
            with self.subTest(course=course["course_id"]):
                assessment = course["final_assessment"]
                for field in ("title", "challenge", "deliverable"):
                    self.assertTrue(assessment[field].strip())
                self.assertEqual(len(assessment["rubric"]), 3)
                self.assertTrue(all(item.strip() for item in assessment["rubric"]))

    def test_portal_uses_local_only_progress_and_unique_namespace(self):
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        index = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn("euplus.negocio.progress.v1", app)
        self.assertIn("localStorage", app)
        self.assertIn("module.quiz.options", app)
        self.assertIn("final_assessment.rubric", app)
        self.assertIn("window.print()", app)
        self.assertIn("href=\"#volume\"", index)
        self.assertIn("progress.js", index)
        self.assertNotIn("google.script.run", app)
        self.assertNotIn("EMPREENDER", app)

    def test_pages_workflow_runs_tests_before_deploy(self):
        workflow = (ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
        self.assertIn("python3 -m unittest discover -s tests -v", workflow)
        self.assertIn("node --test tests/test_progress.js", workflow)
        self.assertIn("needs: test", workflow)
        self.assertIn("actions/deploy-pages@v4", workflow)


if __name__ == "__main__":
    unittest.main()
