#!/opt/homebrew/bin/python3
import base64, datetime, io, json, os, re, struct, subprocess, sys, tempfile, wave
from pathlib import Path

import settings

MODEL = Path(__file__).resolve().with_name('ggml-base.bin')
CLI = '/opt/homebrew/bin/whisper-cli'
CFG = settings.load()
VAULT = settings.notes_dir(CFG)
os.umask(0o077)


def reply(**payload):
    data = json.dumps(payload).encode()
    sys.stdout.buffer.write(struct.pack('<I', len(data)) + data)
    sys.stdout.buffer.flush()


def transcribe(raw, lang):
    if not raw or len(raw) > 960000 or len(raw) % 2:
        raise ValueError('Invalid audio block')
    if max(map(abs, memoryview(raw).cast('h'))) < 100:
        return []
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as out:
        out.setparams((1, 2, 16000, 0, 'NONE', 'NONE'))
        out.writeframes(raw + bytes(max(0, 48000 - len(raw))))
    with tempfile.TemporaryDirectory() as tmp:
        prefix = Path(tmp) / 'result'
        subprocess.run([CLI, '-m', str(MODEL), '-ng', '-t', '4', '-l', lang, '-np',
                        '-oj', '-of', str(prefix), '-f', '-'], input=buf.getvalue(),
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=100)
        result = json.loads(prefix.with_suffix('.json').read_text(errors='replace'))
    return [(s['offsets']['from'], s['offsets']['to'], ' '.join(s['text'].split()))
            for s in result['transcription'] if s['text'].strip()]


def clean(s):
    return re.sub(r'[^\w .,:;!?()\-\u2019\']', ' ', s).strip()


SELF = {'you', 'anda', 'kamu'}


def speaker_name(raw):
    name = ' '.join(clean(str(raw)).replace(':', ' ').split())[:40]
    return 'Me' if name.lower() in SELF else name


def speaker_for(start, end, t0, me, events):
    if t0 is None:
        return None
    if me:
        windows = [me[k] for k in range(int(start // 500), min(len(me), int(end // 500) + 1))]
        if windows and sum(1 for w in windows if w) * 2 > len(windows):
            return 'Me'
    votes = {}
    for t, who in events:
        if t0 + start - 500 <= t <= t0 + end + 2500:
            votes[who] = votes.get(who, 0) + 1
    return max(votes, key=votes.get) if votes else None


def meeting_title(raw):
    value = re.sub(r'^(?:Google )?Meet\s*[-:|]\s*|\s*[-:|]\s*(?:Google )?Meet$', '', raw.strip(), flags=re.I)
    if re.fullmatch(r'(?:Google )?Meet|[a-z]{3}-[a-z]{4}-[a-z]{3}', value, re.I):
        return 'Google Meet'
    return ' '.join(clean(value).split())[:120] or 'Google Meet'


NOTE_NAME = re.compile(r'(\d{4}-\d{2}-\d{2}) (\d{2})\.(\d{2})\.\d{2} (.+) [0-9a-f]{6}\.md')
DURATION = re.compile(r'^Duration: (\d+) min\.$', re.M)
STAMP = re.compile(r'^\*\*(\d+):(\d\d)\b', re.M)


def duration(text):
    """Minutes from start to stop, or an estimate from the last transcript time for older notes."""
    found = DURATION.search(text)
    if found:
        return int(found[1]), False
    stamps = STAMP.findall(text)
    if not stamps:
        return None, False
    m, s = stamps[-1]
    return -(-(int(m) * 60 + int(s)) // 60), True


def note_info(path, with_summary=False):
    """Describe a saved note. Read-only."""
    m = NOTE_NAME.fullmatch(path.name)
    if not m or path.is_symlink() or not path.is_file() or path.stat().st_size > 2_000_000:
        return None
    text = path.read_text(errors='replace')
    first = text.split('\n', 1)[0]
    title = first[2:].strip()[:120] if first.startswith('# ') else m[4]
    has_summary = '\n## Summary\n' in text
    end = text.rstrip()
    status = ('summary' if has_summary else 'pending' if end.endswith('Complete.')
              else 'empty' if end.endswith('No speech recognized.') else 'partial')
    minutes, estimated = duration(text)
    info = {'file': path.name, 'title': title, 'day': m[1], 'time': f'{m[2]}:{m[3]}', 'status': status,
            'minutes': minutes, 'estimated': estimated}
    if with_summary and has_summary:
        body = text.split('\n## Summary\n', 1)[1].split('\n## Transcript\n', 1)[0]
        info['summary'] = ('## Summary\n' + body).strip()
    return info


def meetings(week):
    if not isinstance(week, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', week):
        raise ValueError('Invalid week')
    start = datetime.date.fromisoformat(week)
    end = (start + datetime.timedelta(days=7)).isoformat()
    found = []
    if VAULT.is_dir():
        for path in sorted(VAULT.glob('*.md'), reverse=True):
            if start.isoformat() <= path.name[:10] < end:
                info = note_info(path)
                if info:
                    found.append(info)
    return found


def summary(name):
    if not isinstance(name, str) or not NOTE_NAME.fullmatch(name) or '/' in name:
        raise ValueError('Invalid note name')
    info = note_info(VAULT / name, with_summary=True)
    if not info:
        raise ValueError('Note not found')
    return info


def run():
    note, seconds, lines, ended, events = None, 0, [], False, []
    while True:
        header = sys.stdin.buffer.read(4)
        if not header:
            if note and not lines and not ended:
                note.unlink(missing_ok=True)
            return
        size, = struct.unpack('<I', header)
        if size > 1400000:
            raise ValueError('Block too large')
        msg = json.loads(sys.stdin.buffer.read(size))
        op = msg['op']
        if op == 'check':
            reply(ready=MODEL.is_file() and os.access(CLI, os.X_OK))
            return
        if op == 'config' and not note:
            # Only what the popup needs to build obsidian:// links.
            reply(vault_name=CFG['vault_name'], notes_folder=CFG['notes_folder'])
            return
        if op == 'meetings' and not note:
            reply(meetings=meetings(msg.get('week')))
            return
        if op == 'summary' and not note:
            reply(note=summary(msg.get('file')))
            return
        if op == 'start' and not note and msg.get('consent') is True:
            lang = msg['lang']
            if lang not in ('en', 'id', 'auto') or not MODEL.is_file() or not os.access(CLI, os.X_OK):
                raise ValueError('Check model and language')
            VAULT.mkdir(mode=0o700, parents=True, exist_ok=True)
            if VAULT.is_symlink() or VAULT.stat().st_mode & 0o077:
                raise ValueError('Use a private notes folder (mode 700)')
            now = started = datetime.datetime.now().astimezone()
            title = meeting_title(msg['title'])
            label = re.sub(r'[:?]', ' ', title).strip(' .')
            label = label.encode()[:180].decode(errors='ignore').strip(' .') or 'Meet'
            note = VAULT / (now.strftime('%Y-%m-%d %H.%M.%S') + ' ' + label + ' ' + os.urandom(3).hex() + '.md')
            with note.open('x') as f:
                f.write(f'# {title}\n\n{now.isoformat(timespec="seconds")} · {lang}\n\nLocal transcription. Speaker names come from Meet captions and your mic. Check names and numbers. Times exclude pauses.\n\n## Transcript\n\n')
            reply(ready=True, file=note.name)
        elif note and op == 'audio':
            raw = base64.b64decode(msg['data'], validate=True)
            t0 = msg.get('t0') if isinstance(msg.get('t0'), int) else None
            me = msg.get('me') if isinstance(msg.get('me'), list) else None
            turns = []
            for start, end, text in transcribe(raw, lang):
                text, who = clean(text), speaker_for(start, end, t0, me, events)
                if not text:
                    continue
                if turns and turns[-1][1] == who:
                    turns[-1][2] += ' ' + text
                else:
                    turns.append([start, who, text])
            for start, who, text in turns:
                at = int(seconds + start / 1000)
                line = f'**{at//60:02}:{at%60:02}' + (f' {who}:** ' if who else '** ') + text
                lines.append(line)
                with note.open('a') as f:
                    f.write(line + '\n\n')
            if t0 is not None:
                events = [e for e in events if e[0] > t0 - 600000]
            seconds += len(raw) / 32000
            reply(ok=True, count=len(lines))
        elif note and op == 'speakers':
            for e in msg.get('events', [])[:500]:
                if isinstance(e, dict) and isinstance(e.get('t'), int):
                    who = speaker_name(e.get('who', ''))
                    if who:
                        events.append((e['t'], who))
            reply(noted=len(events))
        elif note and op == 'end':
            ended = True
            with note.open('a') as f:
                for label, words in [('Possible decisions', 'decided|agreed|approved|sepakat|setuju|memutuskan'),
                                     ('Possible actions', 'please|will|follow up|tolong|akan|harus')]:
                    hits = [s for s in lines if re.search(r'\b(' + words + r')\b', s, re.I)]
                    if hits:
                        f.write('## ' + label + ' (review)\n\n' + ''.join('- ' + s + '\n' for s in hits) + '\n')
                # Wall clock from start to stop, pauses included. The popup reads this line.
                elapsed = (datetime.datetime.now().astimezone() - started).total_seconds()
                f.write(f'Duration: {round(elapsed / 60)} min.\n\n')
                f.write('Complete.\n' if lines else 'No speech recognized.\n')
            reply(done=True, count=len(lines), file=note.name)
            return
        else:
            raise ValueError('Start requires consent')


if __name__ == '__main__':
    try:
        run()
    except Exception as exc:
        reply(error=str(exc)[:180] if type(exc) is ValueError else 'Local transcription failed: ' + type(exc).__name__)