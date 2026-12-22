#!/opt/homebrew/bin/python3
"""List finished meeting notes without a summary, fetch named notes, or write one back. Runs on the recording Mac."""
import hashlib, json, os, sys, time
from pathlib import Path

import settings

DIR = settings.notes_dir(settings.load())


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def candidates():
    out = []
    for note in sorted(DIR.glob('*.md')):
        if note.is_symlink() or note.stat().st_size > 2_000_000 or time.time() - note.stat().st_mtime > 14 * 86400:
            continue
        text = note.read_text(errors='replace')
        if text.rstrip().endswith('Complete.') and '\n## Summary\n' not in text:
            out.append({'name': note.name, 'sha': sha(text), 'text': text})
    return out


def get(names):
    """Named finished notes, even if they already have a summary. For regenerating summaries."""
    out = []
    for name in names if isinstance(names, list) else []:
        note = DIR / Path(str(name)).name
        if (note.name != name or note.suffix != '.md' or note.is_symlink() or not note.is_file()
                or note.stat().st_size > 2_000_000):  # same limit as candidates() and the popup helper
            continue
        text = note.read_text(errors='replace')
        if text.rstrip().endswith('Complete.'):
            out.append({'name': note.name, 'sha': sha(text), 'text': text})
    return out


def write(req):
    note = DIR / Path(req['name']).name
    if note.is_symlink() or sha(note.read_text(errors='replace')) != req['sha']:
        return 'changed'
    tmp = note.with_name('.' + note.name + '.tmp')
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(req['text'])
    os.replace(tmp, note)
    return 'ok'


if __name__ == '__main__':
    if sys.argv[1:] == ['list']:
        print(json.dumps(candidates()))
    elif sys.argv[1:] == ['write']:
        print(write(json.load(sys.stdin)))
    elif sys.argv[1:] == ['get']:
        print(json.dumps(get(json.load(sys.stdin))))
    else:
        sys.exit('usage: notes_remote.py list|get|write')
