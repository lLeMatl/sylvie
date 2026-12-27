"""Media stack: TTS/image generation caching, vision data URLs, SRT subtitles."""
import unittest
from pathlib import Path

from sylvie.media import generative, subtitles, vision

from .helpers import FakeProvider, make_app


class GenerativeTests(unittest.TestCase):
    def setUp(self):
        self.app = make_app(self, speech=True, images=True)
        self.out = self.app.settings.data_dir / "files"

    def test_speak_caches_by_text_and_voice(self):
        first = generative.speak(self.app.router, "سلام دنیا", "alloy", self.out)
        size = first.stat().st_size
        again = generative.speak(self.app.router, "سلام دنیا", "alloy", self.out)
        self.assertEqual((first, size), (again, size))
        other = generative.speak(self.app.router, "سلام دنیا", "nova", self.out)
        self.assertNotEqual(first, other)
        provider = self.app.router.providers["fake"]
        self.assertEqual(len(provider.speech_calls), 2)

    def test_speak_opus_for_telegram_voice(self):
        path = generative.speak(self.app.router, "پیام صوتی", "alloy", self.out, fmt="opus")
        self.assertEqual(path.suffix, ".opus")
        provider = self.app.router.providers["fake"]
        self.assertEqual(provider.speech_calls[-1][2], "opus")

    def test_generate_image_is_cached(self):
        first = generative.generate(self.app.router, "یک گربه فضایی", self.out)
        self.assertTrue(first.is_file() and first.read_bytes().startswith(b"\x89PNG"))
        self.assertEqual(generative.generate(self.app.router, "یک گربه فضایی", self.out), first)
        provider = self.app.router.providers["fake"]
        self.assertEqual(len(provider.image_calls), 1)

    def test_image_without_model_is_honest_error(self):
        app = make_app(self)
        with self.assertRaises(Exception):
            app.router.image("x")


class VisionTests(unittest.TestCase):
    def setUp(self):
        self.app = make_app(self, images=True)

    def test_data_url_sniffing(self):
        url = vision.data_url(b"\x89PNG\r\n\x1a\nrest")
        self.assertTrue(url.startswith("data:image/png;base64,"))
        with self.assertRaises(ValueError):
            vision.data_url(b"not an image at all")
        with self.assertRaises(ValueError):
            vision.data_url(b"\x89PNG" + b"x" * (13 * 1024 * 1024))

    def test_describe_image_uses_vision_provider(self):
        provider = self.app.router.providers["fake"]
        provider.replies = ["a cat in space"]
        answer = vision.describe_image(self.app.router, b"\x89PNG\r\n\x1a\npayload", question="what?")
        self.assertEqual(answer, "a cat in space")
        sent = provider.calls[-1][0]["content"]
        self.assertEqual(sent[0]["type"], "text")
        self.assertEqual(sent[1]["type"], "image_url")

    def test_describe_video_needs_ffmpeg(self):
        with self.assertRaises(RuntimeError):
            vision.describe_video(self.app.router, __file__)


class SubtitlesTests(unittest.TestCase):
    def test_srt_timestamp_and_builder(self):
        self.assertEqual(subtitles.srt_timestamp(0), "00:00:00,000")
        self.assertEqual(subtitles.srt_timestamp(3661.5), "01:01:01,500")
        self.assertEqual(subtitles.srt_timestamp(2.999), "00:00:02,999")
        srt = subtitles.build_srt([
            {"start": 0.0, "end": 1.2, "text": "hello"},
            {"start": 1.5, "end": 3.0, "text": "world"},
            {"start": 3.2, "end": 4.0, "text": ""}])
        self.assertEqual(srt.splitlines()[:3], ["1", "00:00:00,000 --> 00:00:01,200", "hello"])
        self.assertIn("2\n00:00:01,500 --> 00:00:03,000\nworld", srt)
        self.assertNotIn("3\n", srt)  # empty segments are skipped

    def test_translate_keeps_sync_or_falls_back(self):
        router_reply = "خط اول\nخط دوم\nخط سوم"
        app = make_app(self, replies=[router_reply])
        segments = [{"start": i, "end": i + 1, "text": f"line {i + 1}"} for i in range(3)]
        translated = subtitles.translate_segments(app.router, segments, "فارسی")
        self.assertEqual([t["text"] for t in translated], ["خط اول", "خط دوم", "خط سوم"])
        self.assertEqual([t["start"] for t in translated], [0, 1, 2])
        # line-count drift: original timings kept, original texts kept
        app.router.providers["fake"].replies = ["فقط یک خط"]
        segments2 = [{"start": 0, "end": 1, "text": "a"}, {"start": 1, "end": 2, "text": "b"}]
        self.assertEqual(subtitles.translate_segments(app.router, segments2, "fa"), segments2)

    def test_make_requires_ffmpeg(self):
        app = make_app(self)
        with self.assertRaises(RuntimeError):
            subtitles.make(app.router, __file__, "/tmp/out.srt")


class MediaToolsTests(unittest.TestCase):
    def test_media_tools_registered_with_levels(self):
        app = make_app(self)
        for name in ("media_convert", "make_subtitles", "describe_media", "generate_image", "speak", "kg_lookup"):
            self.assertIn(name, app.tools.tools, name)
        self.assertEqual(app.tools.tools["kg_lookup"].level.value, "read")
        self.assertEqual(app.tools.tools["media_convert"].level.value, "execute")


if __name__ == "__main__":
    unittest.main()
