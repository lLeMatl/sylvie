"""Fine-tuning: distill owner-rated task history into a fine-tuned model.

Pipeline: build a JSONL dataset from completed tasks with good feedback → upload it to
the OpenAI-compatible files API → start a fine-tuning job → poll until done. The
finished model is used by setting SYLVIE_FT_MODEL=<model> (routed like any provider,
with fallback to the base providers). Tested against a local stub; live use needs a
real OPENAI_API_KEY.
"""
from __future__ import annotations

import json
import secrets
import time
from pathlib import Path

from ..core.http import HttpError

SYSTEM_PROMPT = ("You are Sylvie, an autonomous AI agent. Answer precisely, in the user's language, "
                 "and never claim success without evidence.")


def build_dataset(db, out_path: Path, min_score: int = 4, limit: int = 500) -> dict:
    """Chat-format JSONL from completed, well-rated tasks. Returns counts."""
    rows = db.query(
        "SELECT DISTINCT t.prompt, t.result, t.kind, f.score FROM tasks t "
        "JOIN feedback f ON f.task_id=t.id WHERE t.status='completed' AND t.result<>'' "
        "AND f.score>=? ORDER BY f.score DESC, t.created DESC LIMIT ?", (min_score, limit))
    seen: set[str] = set()
    written = 0
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as fh:
        for row in rows:
            prompt = row["prompt"].strip()
            if not prompt or prompt in seen:
                continue
            seen.add(prompt)
            fh.write(json.dumps({"messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": prompt[:8000]},
                {"role": "assistant", "content": row["result"][:8000]}]}, ensure_ascii=False) + "\n")
            written += 1
    return {"file": str(out_path), "examples": written, "min_score": min_score}


def upload_dataset(http, jsonl_path: Path) -> str:
    """POST /v1/files (multipart) and return the file id."""
    data = jsonl_path.read_bytes()
    boundary = "sylvie" + secrets.token_hex(12)
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\nfine-tune\r\n"
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; "
            f"filename=\"{jsonl_path.name}\"\r\nContent-Type: application/jsonl\r\n\r\n").encode() + data + \
        f"\r\n--{boundary}--\r\n".encode()
    headers = {"content-type": f"multipart/form-data; boundary={boundary}"}
    with http.open("POST", "https://api.openai.com/v1/files", headers, body, service="openai") as resp:
        result = json.loads(resp.read())
    return result["id"]


class FineTuner:
    """Manage fine-tuning jobs on the OpenAI API (or any compatible stub)."""

    def __init__(self, http, base_url: str = "https://api.openai.com/v1"):
        self.http, self.base_url = http, base_url.rstrip("/")

    def start(self, training_file_id: str, base_model: str, suffix: str = "sylvie") -> str:
        payload = {"training_file": training_file_id, "model": base_model, "suffix": suffix[:18]}
        data = self.http.json("POST", self.base_url + "/fine_tuning/jobs", payload, service="openai")
        return data["id"]

    def status(self, job_id: str) -> dict:
        data = self.http.json("GET", self.base_url + f"/fine_tuning/jobs/{job_id}", service="openai")
        return {"id": data["id"], "status": data["status"], "model": data.get("fine_tuned_model") or "",
                "error": data.get("error")}

    def await_job(self, job_id: str, poll=60.0, timeout: float = 3600.0, sleep=time.sleep) -> dict:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            current = self.status(job_id)
            if current["status"] in ("succeeded", "failed", "cancelled"):
                return current
            sleep(poll)
        raise TimeoutError(f"fine-tuning job {job_id} did not finish in {timeout:.0f}s")

    def activate(self, model_name: str) -> str:
        """Print the env wiring; the router picks it up on next start (no restart here)."""
        if not model_name:
            raise ValueError("empty model name")
        return (f"Set SYLVIE_FT_MODEL={model_name} in .env, e.g. with "
                "SYLVIE_ROUTE_CODING=finetuned,openai to prefer it for coding tasks.")


def build_and_start(http, db, base_model: str, out_dir: Path, suffix: str = "sylvie") -> dict:
    dataset = build_dataset(db, Path(out_dir) / "finetune.jsonl")
    if not dataset["examples"]:
        raise RuntimeError("dataset is empty: rate completed tasks with /feedback first")
    file_id = upload_dataset(http, Path(dataset["file"]))
    job_id = FineTuner(http).start(file_id, base_model, suffix)
    return {"dataset": dataset, "file_id": file_id, "job_id": job_id}
