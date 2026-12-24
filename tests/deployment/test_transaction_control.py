import importlib.util
import os
from pathlib import Path
import select
import signal
import sys
import tempfile
import unittest

DIR = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(DIR))
import transaction_control as ctl
import transaction_files as files


class Service:
    def __init__(self, path, fail=None):
        self.path = path
        self.fail = fail
        self.events = []
    def step(self, name):
        self.events.append(name)
        if self.fail == name:
            self.fail = None
            raise RuntimeError(name)
    def assert_single_original(self): self.step('original')
    def stop_and_confirm(self): self.step('stop')
    def start_and_confirm(self): self.step('start')
    def await_real_polling(self): self.step('polling')
    def assert_single_replacement(self): self.step('replacement')

class Watchdog:
    def __init__(self): self.events = []
    def arm(self): self.events.append('arm')
    def disarm(self): self.events.append('disarm')


class ControlTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.target = self.root / 'config'
        self.target.write_bytes(b'old')
        self.target.chmod(0o600)
        self.parent = self.root / 'txs'
        self.parent.mkdir(mode=0o700)
        self.tx = self.parent / 'tx'
        files.prepare(self.tx, [(self.target, b'new')])
        self.service = Service(self.target)
        self.watchdog = Watchdog()
    def tearDown(self): self.tmp.cleanup()
    def test_commit_and_late_watchdog_noop(self):
        self.assertEqual(ctl.run(self.tx, self.service, self.watchdog), 'committed')
        before = list(self.service.events)
        self.assertEqual(ctl.recover(self.tx, self.service), 'committed')
        self.assertEqual(before, self.service.events)
        self.assertEqual(self.target.read_bytes(), b'new')
        self.assertEqual(self.watchdog.events, ['arm', 'disarm'])
    def test_failure_restores_and_fences_late_watchdog(self):
        self.service.fail = 'polling'
        with self.assertRaises(RuntimeError): ctl.run(self.tx, self.service, self.watchdog)
        self.assertEqual(self.target.read_bytes(), b'old')
        before = list(self.service.events)
        self.assertEqual(ctl.recover(self.tx, self.service), 'manual_state_review')
        self.assertEqual(before, self.service.events)
        self.assertEqual(self.service.events, ['original', 'stop', 'start', 'polling', 'stop'])
    def test_watchdog_after_simulated_controller_loss(self):
        ctl._write_marker(self.tx, 'started', b'started\n')
        files.install(self.tx)
        self.assertEqual(ctl.recover(self.tx, self.service), 'restored')
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assertEqual(self.service.events, ['stop', 'start'])
    def test_sigkill_controller_releases_lock_for_recovery(self):
        read_fd, write_fd = os.pipe()
        pid = os.fork()
        if pid == 0:
            try:
                os.close(read_fd)
                with ctl.transaction_lock(self.tx):
                    ctl._write_marker(self.tx, 'started', b'started\n')
                    files.install(self.tx)
                    os.write(write_fd, b'1')
                    signal.pause()
            finally:
                os._exit(0)
        os.close(write_fd)
        try:
            ready, _, _ = select.select([read_fd], [], [], 5)
            self.assertTrue(ready and os.read(read_fd, 1) == b'1')
        finally:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
            os.close(read_fd)
        self.assertEqual(ctl.recover(self.tx, self.service), 'restored')
        self.assertEqual(self.target.read_bytes(), b'old')

    def test_loss_after_replacement_start_never_restarts_old_service(self):
        ctl._write_marker(self.tx, 'started', b'started\n')
        files.install(self.tx)
        ctl._write_marker(self.tx, 'replacement_may_write', b'yes\n')
        self.assertEqual(ctl.recover(self.tx, self.service), 'manual_state_review')
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assertEqual(self.service.events, ['stop'])

    def test_watchdog_before_start_never_stops_service(self):
        self.assertEqual(ctl.recover(self.tx, self.service), 'unchanged')
        self.assertFalse(self.service.events)
    def test_conflict_leaves_service_stopped(self):
        ctl._write_marker(self.tx, 'started', b'started\n')
        self.target.write_bytes(b'operator change')
        with self.assertRaises(ValueError): ctl.recover(self.tx, self.service)
        self.assertEqual(self.service.events, ['stop'])
        self.assertEqual(self.target.read_bytes(), b'operator change')

if __name__ == '__main__': unittest.main()
