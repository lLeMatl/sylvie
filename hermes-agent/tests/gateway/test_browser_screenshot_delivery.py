"""Reproduce the browser screenshot delivery boundary without a live platform.

Browser captures may be intermediate or contain sensitive data, so they must
not be auto-attached merely because a tool returned a screenshot path.
"""
import json

from gateway.platforms.base import BasePlatformAdapter
from gateway.run_media_append import _collect_auto_append_media_tags


def _messages(tool_name, result):
    return [
        {"role": "user", "content": "Please take a screenshot."},
        {"role": "assistant", "tool_calls": [
            {"id": "capture", "function": {"name": tool_name, "arguments": "{}"}},
        ]},
        {"role": "tool", "tool_call_id": "capture", "content": json.dumps(result)},
    ]


def test_browser_screenshot_path_is_not_auto_attached():
    messages = _messages("browser_exec", {"success": True, "screenshot_path": "/tmp/capture.png"})
    tags, voice = _collect_auto_append_media_tags(messages)
    assert tags == []
    assert not voice
    files, _ = BasePlatformAdapter.extract_media("Screenshot captured, but I cannot send it.")
    assert files == []


def test_explicit_directive_is_extracted_for_delivery():
    files, cleaned = BasePlatformAdapter.extract_media("Here is the screenshot.\nMEDIA:/tmp/capture.png")
    assert files == [("/tmp/capture.png", False)]
    assert cleaned == "Here is the screenshot."


def test_image_generator_control_is_auto_attached():
    messages = _messages("image_generate", {"success": True, "image": "/tmp/generated.png"})
    tags, voice = _collect_auto_append_media_tags(messages)
    assert tags == ["MEDIA:/tmp/generated.png"]
    assert not voice
