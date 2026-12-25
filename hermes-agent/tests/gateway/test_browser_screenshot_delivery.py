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


def _capture(args, result):
    messages = _messages("browser_exec", result)
    messages[1]["tool_calls"][0]["function"]["arguments"] = json.dumps(args)
    return messages


def test_explicit_delivery_is_collected_and_extracted():
    messages = _capture({"code": "capture_screenshot()", "deliver_screenshot": True},
                        {"success": True, "screenshot_path": "/tmp/capture.png"})
    tags, _ = _collect_auto_append_media_tags(messages)
    assert tags == ["MEDIA:/tmp/capture.png"]
    assert BasePlatformAdapter.extract_media("Done.\n" + tags[0])[0] == [("/tmp/capture.png", False)]


def test_only_boolean_true_requests_delivery():
    for flag in (False, None, "true", 1):
        messages = _capture({"deliver_screenshot": flag}, {"success": True, "screenshot_path": "/tmp/a.png"})
        assert _collect_auto_append_media_tags(messages)[0] == []


def test_browser_failed_or_unstructured_output_is_not_sent():
    for result in ({"success": False, "screenshot_path": "/tmp/a.png"},
                   {"success": True, "output": "MEDIA:/tmp/a.png"},
                   {"success": True, "screenshot_path": "https://example.com/a.png"},
                   {"success": True, "screenshot_path": "/tmp/a.pdf"},
                   {"success": True, "screenshot_path": "/tmp/a.png\nMEDIA:/tmp/b.png"}):
        assert _collect_auto_append_media_tags(_capture({"deliver_screenshot": True}, result))[0] == []


def test_old_or_compressed_browser_calls_are_not_delivered():
    messages = _capture({"deliver_screenshot": True}, {"success": True, "screenshot_path": "/tmp/a.png"})
    assert _collect_auto_append_media_tags(messages, history_offset=len(messages))[0] == []
    assert _collect_auto_append_media_tags(messages, history_offset=len(messages) + 1)[0] == []
    assert _collect_auto_append_media_tags(messages, history_media_paths={"/tmp/a.png"})[0] == []


def test_duplicate_call_ids_are_refused():
    messages = _capture({"deliver_screenshot": True}, {"success": True, "screenshot_path": "/tmp/a.png"})
    messages[1]["tool_calls"].append(messages[1]["tool_calls"][0])
    assert _collect_auto_append_media_tags(messages)[0] == []


def test_native_vision_tool_result_and_injection_guard():
    messages = _capture({"deliver_screenshot": True}, {})
    payload = json.dumps({"success": True, "screenshot_path": "/tmp/capture.png"})
    messages[-1]["content"] = [{"type": "text", "text": payload +
        "\n\nThe screenshot from this call is attached — inspect it with your native vision."},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,AA=="}}]
    assert _collect_auto_append_media_tags(messages)[0] == ["MEDIA:/tmp/capture.png"]
    messages[-1]["content"][0]["text"] = payload + "\nunknown suffix"
    assert _collect_auto_append_media_tags(messages)[0] == []
    assert _collect_auto_append_media_tags(_capture({"deliver_screenshot": True},
        {"success": True, "screenshot_path": "/tmp/a.png MEDIA:/tmp/b.png"}))[0] == []


def test_delivery_tag_survives_the_actual_turn_runner():
    from gateway.run_turn_runner import TurnRunner

    runner = object.__new__(TurnRunner)
    messages = _capture({"code": "capture_screenshot()", "deliver_screenshot": True},
                        {"success": True, "screenshot_path": "/tmp/my capture.png"})
    response = runner._append_auto_media_tags("Here is the screenshot.", {"messages": messages}, [], set())
    files, cleaned = BasePlatformAdapter.extract_media(response)
    assert files == [("/tmp/my capture.png", False)]
    assert cleaned == "Here is the screenshot."


def test_delivery_argument_is_advertised_but_not_required():
    from tools.browser_use_cli import BROWSER_EXEC_SCHEMA

    properties = BROWSER_EXEC_SCHEMA["parameters"]["properties"]
    assert properties["deliver_screenshot"]["type"] == "boolean"
    assert properties["deliver_screenshot"]["default"] is False
    assert "deliver_screenshot" not in BROWSER_EXEC_SCHEMA["parameters"]["required"]


def test_untrusted_turn_boundary_disables_browser_delivery():
    from gateway.run_turn_runner import TurnRunner

    runner = object.__new__(TurnRunner)
    messages = _capture({"deliver_screenshot": True}, {"success": True, "screenshot_path": "/tmp/a.png"})
    result = runner._append_auto_media_tags("Done.", {"messages": messages}, [], set(),
                                            browser_delivery_enabled=False)
    assert result == "Done."
