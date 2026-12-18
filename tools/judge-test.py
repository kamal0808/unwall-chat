"""The pre-call sorting keeps only well-formed verdicts and stays current (no model call). Run: python3 tools/judge-test.py"""
import importlib.util, json, os
s = importlib.util.spec_from_file_location("relay", os.path.join(os.path.dirname(__file__), "..", "air-relay.py")); r = importlib.util.module_from_spec(s); s.loader.exec_module(r)
w = [{"id": i, "at": 5, "project": "topc", "title": i, "text": "Claude: {braces} which one?"} for i in "abcd"]
got = r.judge(w, {"settings": {}}, "", ask=lambda p: 'Here: ' + json.dumps({
    "a": {"kind": "do", "do": "Pick the first.", "say": "Picked the first.", "client": False},
    "b": {"kind": "do", "say": "no instruction"}, "c": {"kind": "maybe"}, "d": {"kind": "yes", "say": "Merge it?"}, "z": {"kind": "yes", "say": "unknown chat"}}))
assert set(got) == {"a", "d"}, got
assert got["a"]["at"] == 5 and got["a"]["client"] is False
assert got["d"]["client"] is True  # not said: treated as client work, so it stays off the voice
print("ok")
