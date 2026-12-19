import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class PublicCatalogTests(unittest.TestCase):
    def test_catalog_is_static_complete_and_precedes_access(self):
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        manifest = json.loads((ROOT / "data" / "cursos.json").read_text(encoding="utf-8"))
        match = re.search(r'<section id="public-course-summary".*?</section>', html, re.S)
        self.assertIsNotNone(match, "catálogo precisa estar no HTML para indexação e previews")
        summary = match.group(0)
        self.assertLess(html.index(summary), html.index('id="euplus-sync-root"'))
        self.assertEqual(len(manifest), 10)
        self.assertEqual(sum(len(course["module_files"]) for course in manifest), 70)
        self.assertEqual(len(re.findall(r'<li(?:\s|>)', summary)), 10)
        for course in manifest:
            with self.subTest(course=course["course_id"]):
                self.assertIn(f'<strong class="public-course-title">{course["title"]}</strong>', summary)
                self.assertIn(course["summary"], summary)
                self.assertIn(f'≈{course["estimated_workload_hours"]} h', summary)
        self.assertIn("Formação aberta, sem cobrança; certificado sem pagamento.", summary)
        self.assertIn("sem código de e-mail", summary)
        self.assertIn("sem passe temporário", summary)


if __name__ == "__main__":
    unittest.main()
