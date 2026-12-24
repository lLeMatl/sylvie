import importlib.util
import io
from pathlib import Path
import tarfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/stage_candidate.py'
spec = importlib.util.spec_from_file_location('stage_candidate', SCRIPT)
stage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage)


def archive(items):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w') as tar:
        for name, data, kind in items:
            info = tarfile.TarInfo(name)
            info.type = kind
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    buf.seek(0)
    return buf


class CandidateStagingTests(unittest.TestCase):
    def setUp(self):
        self.members = [(name, b'data', tarfile.REGTYPE) for name in (*stage.OVERLAY, stage.PROBE)]

    def test_accepts_exact_regular_files_only(self):
        self.assertEqual(len(stage.extract_overlay(archive(self.members))), 5)
        for members in (self.members[:-1], self.members + [self.members[0]],
                        self.members + [('../escape', b'', tarfile.REGTYPE)],
                        self.members[:-1] + [(stage.PROBE, b'', tarfile.SYMTYPE)]):
            with self.assertRaises(ValueError):
                stage.extract_overlay(archive(members))

    def test_real_git_archive_is_accepted(self):
        import subprocess
        repo = SCRIPT.parents[2]
        data = subprocess.check_output(['git', '-C', str(repo), 'archive', '--format=tar', 'HEAD', '--', *stage.OVERLAY, stage.PROBE])
        self.assertEqual(len(stage.extract_overlay(io.BytesIO(data))), 5)

    def test_rejects_staged_untracked_renamed_and_overlapping_changes(self):
        stage.check_status(b'')
        stage.check_status(b' M hermes-agent/some-local-file.py\0')
        for status in (b'?? untracked\0', b'M  staged\0', b' R old\0new\0',
                       b' M ' + stage.OVERLAY[0].encode() + b'\0', b' M missing-nul'):
            with self.assertRaises(ValueError):
                stage.check_status(status)


if __name__ == '__main__': unittest.main()
