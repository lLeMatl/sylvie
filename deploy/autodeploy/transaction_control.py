"""Testable control state machine for a future gateway relay cutover.

No production service implementation or deployment entrypoint exists here.
A real caller must implement and independently test service and watchdog
adapters, enforce a bounded controller lifetime, and verify exact identity,
preflight, backups, credentials, and single-poller ownership. Database state is
never rolled back here.
"""
import contextlib
import fcntl
import os
from pathlib import Path
import stat

import transaction_files as files


@contextlib.contextmanager
def transaction_lock(directory):
    directory = Path(directory)
    files._private_dir(directory)
    path = directory / 'control.lock'
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
                or info.st_nlink != 1):
            raise ValueError('Unsafe transaction lock')
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def _marker(directory, name, allowed):
    try:
        content, _ = files._read_file(Path(directory) / name, private=True)
    except FileNotFoundError:
        return None
    if content not in allowed:
        raise ValueError('Invalid transaction marker')
    return content


def _write_marker(directory, name, value):
    files._write_new(Path(directory) / name, value, 0o600)
    files._sync_dir(Path(directory))


def _completion(directory):
    return _marker(directory, 'completed', {b'committed\n', b'restored\n', b'manual_state_review\n'})


def recover(directory, service):
    """Watchdog entry: restore only known images, never restore database state.

    service.stop_and_confirm() must also ensure the process has exited.
    service.start_and_confirm() starts the prior single service only. If the
    replacement may have written state, restoration stops short of restarting
    the prior service and returns 'manual_state_review'. On file conflict the
    service stays stopped and the exception propagates.
    """
    with transaction_lock(directory):
        complete = _completion(directory)
        if complete:
            return complete.decode('ascii').strip()
        if _marker(directory, 'started', {b'started\n'}) is None:
            return 'unchanged'
        service.stop_and_confirm()
        files.restore(directory)
        if _marker(directory, 'replacement_may_write', {b'yes\n'}):
            # New code might have migrated or updated state. Do not restart old
            # code automatically against a potentially incompatible database.
            _write_marker(directory, 'completed', b'manual_state_review\n')
            return 'manual_state_review'
        service.start_and_confirm()
        _write_marker(directory, 'completed', b'restored\n')
        return 'restored'


def run(directory, service, watchdog):
    """Schedule an independent watchdog, replace files, then verify readiness.

    service.assert_single_original() and service.await_real_polling() must be
    strict, bounded checks in the eventual implementation. watchdog.arm()
    must prove the scheduled recovery is durable before returning. Once a
    commit marker is durably written, later watchdog invocations do nothing.
    """
    armed = False
    with transaction_lock(directory):
        if _completion(directory) or _marker(directory, 'started', {b'started\n'}):
            raise ValueError('Transaction already used')
        service.assert_single_original()
        watchdog.arm()
        armed = True
        _write_marker(directory, 'started', b'started\n')
        try:
            service.stop_and_confirm()
            files.install(directory)
            # Fence the point at which new code could write/migrate state, even
            # if start fails or the controller is killed immediately afterward.
            _write_marker(directory, 'replacement_may_write', b'yes\n')
            service.start_and_confirm()
            service.await_real_polling()
            files.verify_installed(directory)
            service.assert_single_replacement()
        except Exception:
            # Do not touch state.db or restore any older database. If restoring
            # the files fails, leave the service stopped and the watchdog armed.
            service.stop_and_confirm()
            files.restore(directory)
            if _marker(directory, 'replacement_may_write', {b'yes\n'}):
                _write_marker(directory, 'completed', b'manual_state_review\n')
            else:
                service.start_and_confirm()
                _write_marker(directory, 'completed', b'restored\n')
            try:
                watchdog.disarm()
            except Exception:
                pass
            armed = False
            raise
        # If marker publication itself fails, do not guess whether it reached
        # disk and do not initiate a competing rollback. The watchdog will
        # decide from the durable marker, or stop for manual review if corrupt.
        _write_marker(directory, 'completed', b'committed\n')
    if armed:
        # A failure to cancel is safe: the durable marker fences recovery.
        try:
            watchdog.disarm()
        except Exception:
            pass
    return 'committed'
