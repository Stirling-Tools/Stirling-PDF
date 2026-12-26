import io
import json
import tempfile
import unittest
from contextlib import chdir, redirect_stderr
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.translations import auto_translate, batch_translator


class TraditionalChineseTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(chdir(self.enterContext(tempfile.TemporaryDirectory())))

    def locale(self, language, content):
        path = Path("frontend/public/locales") / language / "translation.toml"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def messages(self, language, batch):
        with patch.object(batch_translator, "OpenAI") as client:
            create = client.return_value.chat.completions.create
            chunk = Mock(usage=None, choices=[Mock()])
            chunk.choices[0].delta.content = "{}"
            create.return_value = [chunk]
            translator = batch_translator.BatchTranslator("unused")
            translator.translate_batch(batch, *batch_translator.get_language_info(language))
            return [m["content"] for m in create.call_args.kwargs["messages"]]

    def merge(self, language, *batches):
        paths = []
        for i, data in enumerate(batches):
            path = Path(f"batch_{i}_translated.json")
            path.write_text(json.dumps(data), encoding="utf-8")
            paths.append(path)
        output = auto_translate.merge_translations(paths, language)
        return json.loads(Path(output).read_text(encoding="utf-8"))

    def test_retranslation_only_supplies_relevant_previous_values(self):
        self.locale("zh-TW", '[tool]\nname = "標註"\nother = "其他"\nhint = "[UNTRANSLATED] old"')
        batch = {"tool.name": "Annotate", "tool.hint": "New hint", "tool.new": "New"}
        system, request = self.messages("zh-TW", batch)
        self.assertIn("Traditional Chinese", system)
        self.assertIn("Taiwan", system)
        self.assertIn("標註", request)
        self.assertNotIn("其他", request)
        self.assertNotIn("UNTRANSLATED", request)
        self.assertEqual(json.loads(request.split("Translate this JSON:\n\n")[-1]), batch)

    def test_reference_uses_the_same_dotted_keys_as_extraction(self):
        self.locale("zh-TW", '"tool.name" = "標註"\n[tool]\nhint = "為連結加上標籤"')
        batch = {"tool.name": "Annotate", "tool.hint": "Tag link"}
        self.assertEqual(batch_translator.zh_tw_reference(batch), {"tool.name": "標註", "tool.hint": "為連結加上標籤"})

    def test_merged_batches_keep_english_search_aliases_once(self):
        self.locale("en-US", '[home.addPageNumbers]\ntags = "number, page numbers, bates"\n[ocr]\ntags = "scan"')
        batch = {"home.addPageNumbers.tags": "頁碼，Bates、編號", "ocr.tags": "掃描, Scan,scan"}
        merged = self.merge("zh-TW", batch, {"other.panel.tags": "標籤"})
        self.assertEqual(merged["home.addPageNumbers.tags"], "頁碼,Bates,編號,number,page numbers")
        self.assertEqual(merged["ocr.tags"], "掃描,Scan")
        self.assertEqual(merged["other.panel.tags"], "標籤")
        self.assertEqual(self.merge("zh-TW", merged), merged)

    def test_viewer_collision_warns_without_rewriting_the_translation(self):
        self.locale("zh-TW", '[workbenchBar]\ntoggleComments = "註解"')
        update = {"workbenchBar.annotate": "註解"}
        with redirect_stderr(io.StringIO()) as warnings:
            self.assertEqual(self.merge("zh-TW", update), update)
        self.assertIn("workbenchBar.toggleComments", warnings.getvalue())
        with redirect_stderr(io.StringIO()) as warnings:
            self.merge("zh-TW", update, {"workbenchBar.toggleComments": "留言"})
        self.assertEqual(warnings.getvalue(), "")

    def test_other_locales_do_not_use_taiwan_guidance_or_merge_rules(self):
        batch = {"home.ocr.tags": "scan", "workbenchBar.annotate": "Annotate"}
        system, request = self.messages("zh-CN", batch)
        self.assertNotIn("Taiwan", system)
        self.assertEqual(request, 'Translate this JSON:\n\n{"home.ocr.tags":"scan","workbenchBar.annotate":"Annotate"}')
        self.assertEqual(self.merge("zh-CN", batch), batch)
