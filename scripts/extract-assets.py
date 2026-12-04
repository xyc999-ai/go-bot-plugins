"""Copy only declared display files from a previous immutable Release bundle."""
import pathlib
import stat
import sys
import zipfile

archive, identity, dest, *names = sys.argv[1:]
with zipfile.ZipFile(archive) as bundle:
    for name in names:
        if name in ('.', '..', '') or any(c in name for c in '/\\'):
            raise ValueError('Invalid asset filename')
        entry = bundle.getinfo(identity + '/' + name)
        if entry.is_dir() or stat.S_ISLNK(entry.external_attr >> 16) or entry.file_size > 128 * 1024 * 1024:
            raise ValueError('Invalid asset entry')
        pathlib.Path(dest, name).write_bytes(bundle.read(entry))
