"""GitHub REST connector. Writes go to a new branch + Pull Request; never to the default branch."""
from __future__ import annotations

import base64
import re
import urllib.parse

from ..core.http import HttpError


class GitHub:
    API = "https://api.github.com"

    def __init__(self, token: str, http):
        self.token, self.http = token, http

    def call(self, method: str, path: str, payload=None):
        if not self.token:
            raise RuntimeError("GITHUB_TOKEN is not configured (use a fine-grained token)")
        return self.http.json(method, self.API + path, payload,
                              {"authorization": f"Bearer {self.token}", "accept": "application/vnd.github+json"},
                              service="github")

    @staticmethod
    def _repo(repo: str) -> str:
        if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
            raise ValueError("repo must be owner/name")
        return f"/repos/{repo}"

    def repo(self, repo: str) -> dict:
        data = self.call("GET", self._repo(repo))
        return {k: data.get(k) for k in ("full_name", "default_branch", "private", "open_issues_count", "pushed_at")}

    def issues(self, repo: str) -> list:
        return [{"number": i["number"], "title": i["title"]} for i in
                self.call("GET", self._repo(repo) + "/issues?state=open&per_page=20") if "pull_request" not in i]

    def workflow_runs(self, repo: str) -> list:
        runs = self.call("GET", self._repo(repo) + "/actions/runs?per_page=5")["workflow_runs"]
        return [{"name": r["name"], "status": r["status"], "conclusion": r["conclusion"]} for r in runs]

    def propose_change(self, repo: str, branch: str, path: str, content: str, message: str) -> str:
        base = self._repo(repo)
        default = self.repo(repo)["default_branch"]
        if branch == default or not re.fullmatch(r"sylvie/[\w./-]+", branch) or ".." in branch:
            raise ValueError("branch must start with sylvie/ and differ from the default branch")
        sha = self.call("GET", f"{base}/git/ref/heads/{default}")["object"]["sha"]
        try:
            self.call("POST", f"{base}/git/refs", {"ref": f"refs/heads/{branch}", "sha": sha})
        except HttpError as exc:
            if exc.status != 422:  # 422 = branch already exists
                raise
        quoted = urllib.parse.quote(path)
        payload = {"message": message, "branch": branch, "content": base64.b64encode(content.encode()).decode()}
        try:
            payload["sha"] = self.call("GET", f"{base}/contents/{quoted}?ref={urllib.parse.quote(branch)}")["sha"]
        except HttpError as exc:
            if exc.status != 404:
                raise
        self.call("PUT", f"{base}/contents/{quoted}", payload)
        return self.call("POST", f"{base}/pulls", {"title": message, "head": branch, "base": default,
                                                   "body": "Proposed by Sylvie. Review before merging."})["html_url"]
