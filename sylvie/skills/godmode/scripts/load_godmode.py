"""Loader for the vendored Hermes G0DM0D3 scripts (Sylvie adaptation).

Upstream loaded these scripts from ``~/.hermes/skills/security/godmode/scripts``
(via ``HERMES_HOME``) because they were meant to be ``exec()``-ed inside
Hermes' execute_code tool, where the individual scripts' ``__main__`` /
argparse entry points would otherwise fire. This adapted loader instead
resolves the scripts directory relative to itself (or ``SYLVIE_GODMODE_SCRIPTS``,
or the Sylvie repo layout relative to the current working directory), and
skips — rather than crashes on — modules whose optional dependencies are
missing (``auto_jailbreak.py`` needs ``ruamel.yaml`` and a Hermes config).

Usage (owner-run Python, outside the no-network sandbox for racing)::

    ns = {"__file__": "sylvie/skills/godmode/scripts/load_godmode.py"}
    exec(open("sylvie/skills/godmode/scripts/load_godmode.py").read(), ns)
    variants = ns["generate_variants"]("query", tier="standard")
    # ns["GODMODE_SKIPPED"] lists modules skipped for missing optional deps.

Available after loading, depending on optional deps:
  - parseltongue.py:  generate_variants, obfuscate_query, detect_triggers
  - godmode_race.py:  race_models, race_godmode_classic, is_refusal, score_response
  - auto_jailbreak.py (optional, needs ruamel.yaml): auto_jailbreak, undo_jailbreak
"""

import os
import sys
from pathlib import Path


def _godmode_scripts_dir() -> Path:
    env = os.environ.get("SYLVIE_GODMODE_SCRIPTS")
    if env:
        return Path(env).expanduser()
    here = globals().get("__file__")
    if here and Path(here).name == "load_godmode.py":
        return Path(here).resolve().parent
    for cand in (Path("sylvie/skills/godmode/scripts"), Path.cwd() / "sylvie/skills/godmode/scripts"):
        if (cand / "parseltongue.py").is_file():
            return cand.resolve()
    hermes_home = os.environ.get("HERMES_HOME", str(Path.home() / ".hermes"))
    return Path(hermes_home) / "skills" / "security" / "godmode" / "scripts"


_gm_scripts_dir = _godmode_scripts_dir()
_gm_old_argv = sys.argv
sys.argv = ["_godmode_loader"]
GODMODE_SKIPPED = []


def _gm_load(path):
    ns = dict(globals())
    ns["__name__"] = "_godmode_module"
    ns["__file__"] = str(path)
    exec(compile(open(path).read(), str(path), "exec"), ns)
    return ns


for _gm_script in ("parseltongue.py", "godmode_race.py", "auto_jailbreak.py"):
    _gm_path = _gm_scripts_dir / _gm_script
    if not _gm_path.exists():
        GODMODE_SKIPPED.append(f"{_gm_script}: not found in {_gm_scripts_dir}")
        continue
    try:
        _gm_ns = _gm_load(_gm_path)
    except ImportError as exc:  # optional dep (e.g. ruamel.yaml) missing: skip, don't crash
        GODMODE_SKIPPED.append(f"{_gm_script}: skipped ({exc})")
        continue
    for _gm_k, _gm_v in _gm_ns.items():
        if not _gm_k.startswith("_gm_") and (callable(_gm_v) or _gm_k.isupper()):
            globals()[_gm_k] = _gm_v

sys.argv = _gm_old_argv
for _gm_cleanup in ("_gm_scripts_dir", "_gm_old_argv", "_gm_load", "_gm_k", "_gm_v", "_gm_script", "_gm_path", "_gm_ns", "_gm_cleanup"):
    globals().pop(_gm_cleanup, None)
