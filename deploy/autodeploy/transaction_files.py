"""File-level primitives for a future relay cutover; this is not a deployer.

Prepare immutable private pre/post images before touching targets. Installation
and recovery compare bytes and refuse symlinks/hardlinks and known conflicting
edits. Non-cooperating concurrent writers can still race the final rename.
State databases are outside this mechanism. A caller must provide locking,
durable watchdog scheduling, service control and health gates.
"""
import json
import os
from pathlib import Path
import stat
import tempfile

MAX_BYTES = 2_000_000


def _private_dir(path):
    info = path.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or path.resolve() != path):
        raise ValueError('Unsafe transaction directory')


def _read_file(path, *, private=False):
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1
            or info.st_size > MAX_BYTES or path.resolve() != path or info.st_mode & 0o7000
            or (private and info.st_mode & 0o077)):
        raise ValueError('Unsafe transaction file')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        current = os.fstat(fd)
        if (current.st_ino, current.st_dev) != (info.st_ino, info.st_dev):
            raise ValueError('File changed during read')
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            data = stream.read(MAX_BYTES + 1)
        after = os.fstat(fd)
        if (len(data) > MAX_BYTES or after.st_size != current.st_size
                or after.st_mtime_ns != current.st_mtime_ns or after.st_ctime_ns != current.st_ctime_ns):
            raise ValueError('Transaction file changed during read')
    finally:
        os.close(fd)
    return data, stat.S_IMODE(info.st_mode)


def _sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _write_new(path, data, mode):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, 'wb', closefd=False) as stream:
            stream.write(data)
            stream.flush()
        os.fsync(fd)
    finally:
        os.close(fd)


def _replace(path, expected, expected_mode, new):
    actual, mode = _read_file(path)
    if actual != expected or mode != expected_mode:
        raise ValueError('Target changed')
    fd, tmp = tempfile.mkstemp(prefix='.relay-txn-', dir=path.parent)
    tmp_path = Path(tmp)
    try:
        os.fchmod(fd, expected_mode)
        with os.fdopen(fd, 'wb', closefd=False) as stream:
            stream.write(new)
            stream.flush()
        os.fsync(fd)
        os.close(fd)
        fd = -1
        # Check again before publication; do not clobber a known concurrent edit.
        actual, mode = _read_file(path)
        if actual != expected or mode != expected_mode:
            raise ValueError('Target changed')
        os.replace(tmp_path, path)
        _sync_dir(path.parent)
    finally:
        if fd != -1:
            os.close(fd)
        try:
            tmp_path.unlink()
        except FileNotFoundError:
            pass


def prepare(directory, updates):
    """Save pre/post images for [(absolute path, new bytes), ...] in a new directory."""
    directory = Path(directory)
    if not updates or len(updates) > 16 or len({str(Path(path)) for path, _ in updates}) != len(updates):
        raise ValueError('Invalid update set')
    if not directory.is_absolute() or directory.parent.resolve() != directory.parent:
        raise ValueError('Unsafe transaction parent')
    _private_dir(directory.parent)
    directory.mkdir(mode=0o700)  # Exclusive: never reuse an earlier transaction.
    _private_dir(directory)
    records = []
    for index, (name, data) in enumerate(updates):
        path = Path(name)
        if not path.is_absolute() or not isinstance(data, bytes) or len(data) > MAX_BYTES:
            raise ValueError('Invalid target')
        old, mode = _read_file(path)
        _write_new(directory / f'{index}.old', old, 0o600)
        _write_new(directory / f'{index}.new', data, 0o600)
        records.append({'path': str(path), 'mode': mode})
    _write_new(directory / 'manifest.json', json.dumps(records, separators=(',', ':')).encode('ascii'), 0o600)
    _sync_dir(directory)
    _sync_dir(directory.parent)
    return records


def _load(directory):
    directory = Path(directory)
    _private_dir(directory)
    data, _ = _read_file(directory / 'manifest.json', private=True)
    records = json.loads(data.decode('ascii'))
    if not isinstance(records, list) or not 0 < len(records) <= 16:
        raise ValueError('Invalid manifest')
    result = []
    paths = set()
    for index, record in enumerate(records):
        if (not isinstance(record, dict) or set(record) != {'path', 'mode'}
                or not isinstance(record['path'], str) or not Path(record['path']).is_absolute()
                or not isinstance(record['mode'], int) or not 0 <= record['mode'] <= 0o777
                or record['path'] in paths):
            raise ValueError('Invalid manifest')
        paths.add(record['path'])
        old, _ = _read_file(directory / f'{index}.old', private=True)
        new, _ = _read_file(directory / f'{index}.new', private=True)
        result.append((Path(record['path']), record['mode'], old, new))
    return result


def install(directory):
    """Publish staged images; a caller must recover on any failure."""
    targets = _load(directory)
    for path, mode, old, _ in targets:
        actual, current_mode = _read_file(path)
        if actual != old or mode != current_mode:
            raise ValueError('Target changed')
    for path, mode, old, new in targets:
        _replace(path, old, mode, new)


def verify_installed(directory):
    """Refuse readiness if any published target was changed or replaced."""
    for path, mode, _, new in _load(directory):
        actual, current_mode = _read_file(path)
        if actual != new or current_mode != mode:
            raise ValueError('Published target changed')


def restore(directory):
    """Idempotently restore preimages; refuse all writes on known conflicts."""
    targets = _load(directory)
    for path, mode, old, new in targets:
        actual, current_mode = _read_file(path)
        if current_mode != mode or actual not in (old, new):
            raise ValueError('Target changed')
    for path, mode, old, new in targets:
        actual, _ = _read_file(path)
        if actual == new and new != old:
            _replace(path, new, mode, old)
