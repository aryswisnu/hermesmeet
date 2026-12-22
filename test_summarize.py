import json, os, re, subprocess, sys, tempfile, stat
from pathlib import Path
root = Path(__file__).resolve().parent
NOTE = "# Sync\n\n2026-12-21T10:00:00+08:00 · en\n\nLocal transcription.\n\n## Transcript\n\n**00:00 Jordan:** Ship it Monday.\n\nComplete.\n"
with tempfile.TemporaryDirectory() as t:
    t = Path(t)
    notes = t / 'Documents/ObsidianVault/Meetings'; notes.mkdir(parents=True)
    cfg = t / 'config.json'
    cfg.write_text(json.dumps({'owner': 'Sam', 'role': 'Team Lead', 'org': 'Acme'}))
    # For the in-process import below. HM_RUN keeps its log and state out of the real run/ folder.
    os.environ['HM_CONFIG'] = str(cfg)
    os.environ['HM_RUN'] = str(t / 'run')
    mirror = t / 'mirror'; mirror.mkdir()
    (notes / 'a.md').write_text(NOTE)
    (notes / 'live.md').write_text(NOTE.replace('Complete.\n', ''))
    (notes / 'done.md').write_text(NOTE.replace('## Transcript', '## Summary\n\n- old\n\n## Transcript'))
    stub = t / 'claude'
    SAM = ('for Sam, Team Lead at Acme.', 'speaker "Me" is Sam.', '### What concerns you as Team Lead\n')
    def make_stub(result, touch=None, expect=SAM):
        body = f"import json,sys,pathlib\nprompt=sys.stdin.read()\nassert '--tools' in sys.argv and sys.argv[sys.argv.index('--tools')+1]==''\nassert 'Ship it Monday' in prompt and 'untrusted' in prompt\nassert all(s in prompt for s in {expect!r}) and '__' not in prompt, 'prompt built from config'\nimport os\nassert 'ANTHROPIC_API_KEY' not in os.environ and 'ANTHROPIC_BASE_URL' not in os.environ, 'must use the subscription login'\n"
        if touch: body += f"pathlib.Path({str(touch)!r}).write_text('edited by user')\n"
        body += f"print(json.dumps({{'result': {result!r}}}))\n"
        stub.write_text('#!' + sys.executable + '\n' + body); stub.chmod(0o700)
    env = dict(os.environ, HOME=str(t), HM_REMOTE='local', HM_CLAUDE=str(stub), HM_MIRROR=str(mirror), HM_RUN=str(t / 'run'),
               ANTHROPIC_API_KEY='test-not-a-key', ANTHROPIC_BASE_URL='http://127.0.0.1:9')
    run = lambda: subprocess.run([sys.executable, str(root / 'summarize.py')], env=env, check=True, timeout=60)
    logged = lambda: (t / 'run/summarize.log').read_text()
    GOOD = ('## Summary\n\nParticipants: Jordan.\n\n### TL;DR\n\nShip on Monday \u2014 agreed.\n\n### What was discussed\n\n- Shipping.\n\n'
            '### Key concerns\n\nNone.\n\n### Agreed rules and decisions\n\n- Ship Monday.\n\n### Action items\n\n| Owner | Action |\n|---|---|\n| Jordan | Ship. |\n\n'
            '### Still open\n\n- None.\n\n### What concerns you as Team Lead\n\nNothing was assigned to you.\n\nMy take: ship it.')
    make_stub(GOOD)
    run()
    a = (notes / 'a.md').read_text()
    assert a.index('## Summary') < a.index('## Transcript') and 'Ship on Monday, agreed.' in a and '\u2014' not in a, a
    assert a.endswith('Complete.\n') and '**00:00 Jordan:** Ship it Monday.' in a
    assert (mirror / 'a.md').read_text() == a and stat.S_IMODE((mirror / 'a.md').stat().st_mode) == 0o600
    assert (notes / 'live.md').read_text() == NOTE.replace('Complete.\n', '') and 'old' in (notes / 'done.md').read_text()
    run(); assert (notes / 'a.md').read_text() == a, 'second run must not change a summarized note'
    print('PASS summary inserted once, mirror private, unfinished and done notes untouched')
    (notes / 'b.md').write_text(NOTE)
    make_stub('Sure! Here is a summary.')
    for _ in range(4): run()
    assert (notes / 'b.md').read_text() == NOTE
    assert json.loads((t / 'run/summary-state.json').read_text()) and (t / 'run/summarize.log').read_text().count('failed b.md') == 3
    print('PASS bad output rejected and retries capped')
    (notes / 'b.md').unlink(); (notes / 'old.md').write_text(NOTE)
    make_stub('## Summary\n\n- x\n\n### Decisions\n\n- None.\n\n### Action items\n\n- None.')
    run()
    assert (notes / 'old.md').read_text() == NOTE, 'old-format summary must be rejected'
    print('PASS summary without the new sections rejected')
    (notes / 'old.md').unlink(); (notes / 'c.md').write_text(NOTE)
    make_stub(GOOD, touch=notes / 'c.md')
    run()
    assert (notes / 'c.md').read_text() == 'edited by user'
    print('PASS a note edited during summarizing is not overwritten')
    redo = lambda *names: subprocess.run([sys.executable, str(root / 'summarize.py'), '--redo', *names], env=env, timeout=60,
                                         capture_output=True, text=True)
    make_stub(GOOD.replace('Ship it.', 'Ship it now.').replace('Participants: Jordan.', 'Participants: Jordan, redone.'))
    r = redo('done.md', 'live.md', '../a.md', 'missing.md')
    after = (notes / 'done.md').read_text()
    assert r.returncode == 1 and 'ok: done.md' in r.stdout and r.stdout.count('skipped') == 3, r.stdout + r.stderr
    assert after.count('## Summary') == 1 and 'Participants: Jordan, redone.' in after and '- old' not in after, after
    # Taking the new summary out gives back the original note byte for byte.
    assert after.replace(after[after.index('## Summary'):after.index('## Transcript')], '') == NOTE, after
    assert (notes / 'live.md').read_text() == NOTE.replace('Complete.\n', ''), 'unfinished notes are never touched'
    assert (mirror / 'done.md').read_text() == after
    assert redo('a.md').returncode == 0 and (notes / 'a.md').read_text().count('## Summary') == 1
    print('PASS redo replaces the old summary once, skips unfinished, missing and path names, updates mirror')

    # Reviewer acceptance: every template section is required, in order.
    sys.path.insert(0, str(root))
    import summarize as sm
    good = GOOD.replace('\u2014', ',')
    assert sm.valid(good), 'the no-concerns form ("None.") must be accepted'
    assert sm.valid(good.replace('### Key concerns\n', '### Key concerns raised by Jordan\n'))
    drop = lambda h: re.sub(r'### ' + re.escape(h) + r'\n\n.*?(?=\n### |\Z)', '', good, flags=re.S)
    broken = {
        'participants': good.replace('Participants: Jordan.\n\n', ''),
        'main content': drop('What was discussed'),
        'key concerns': drop('Key concerns'),
        'decisions': drop('Agreed rules and decisions'),
        'action items': drop('Action items'),
        'still open': drop('Still open'),
        'your section': drop('What concerns you as Team Lead'),
        'other role heading': good.replace('as Team Lead', 'as Head of Sales'),
        'my take': good.replace('\n\nMy take: ship it.', ''),
        'tl;dr': drop('TL;DR'),
        'order': good.replace('### Still open', '### TEMP').replace('### Action items', '### Still open').replace('### TEMP', '### Action items'),
        'empty section': good.replace('- Shipping.', ''),
        'extra h2': good.replace('### Still open', '## Still open'),
        'old format': '## Summary\n\n- x\n\n### Decisions\n\n- None.\n\n### Action items\n\n- None.',
    }
    for case, text in broken.items():
        assert text != good, case
        assert not sm.valid(text), f'{case} must be rejected'
    print('PASS every template section required in order; empty concerns kept as "None."')

    # With no config at all: no names, a neutral reader and a plain "What concerns you" heading.
    probe = ('import summarize as s; print(s.YOU_HEADING); print(s.PROMPT.splitlines()[0]); print(s.MIRROR); '
             'print(repr(s.CFG["remote"]))')
    clean_env = {k: v for k, v in os.environ.items() if k not in ('HM_MIRROR', 'HM_REMOTE')}
    out = subprocess.run([sys.executable, '-c', probe], cwd=root, capture_output=True, text=True, timeout=30,
                         env=dict(clean_env, HM_CONFIG=str(t / 'missing.json'), HOME=str(t))).stdout.splitlines()
    assert out == ['What concerns you', 'You summarize one meeting transcript for the note owner. Write to them as "you".',
                   'None', "''"], out  # no remote means notes are read on this machine, no SSH
    print('PASS defaults carry no personal details')

    # Reviewer finding A: an unchanged copy of config.example.json works on one Mac (summarizes locally) ...
    example_env = dict(env, HM_CONFIG=str(root / 'config.example.json'))
    del example_env['HM_REMOTE']  # no test override: the example's own `remote` decides
    (notes / 'example.md').write_text(NOTE)
    make_stub(GOOD.replace('### What concerns you as Team Lead', '### What concerns you'),
              expect=('for the note owner.', 'speaker "Me" is the note owner.', '### What concerns you\n'))
    subprocess.run([sys.executable, str(root / 'summarize.py')], env=example_env, check=True, timeout=60)
    assert '## Summary' in (notes / 'example.md').read_text(), 'unchanged example config must summarize on this Mac'
    # ... and an unreachable remote is logged once, not silently ignored or repeated every minute.
    bad = t / 'bad-remote.json'
    bad.write_text(json.dumps({'remote': 'nobody@unreachable.invalid', 'remote_key': str(t / 'no-key')}))
    bad_env = dict(example_env, HM_CONFIG=str(bad))
    for _ in range(2):
        subprocess.run([sys.executable, str(root / 'summarize.py')], env=bad_env, check=True, timeout=90)
    assert logged().count('cannot list notes') == 1, logged()
    print('PASS example config summarizes locally; unreachable remote logged once')

    # Mirror guard (reviewer): inside a git checkout a note is copied only if git confirms it is ignored.
    git = lambda *a: subprocess.run(['git', *a], check=True, capture_output=True)
    repo = t / 'vault-repo'; (repo / 'Meetings').mkdir(parents=True); git('-C', str(repo), 'init', '-q')
    sm.MIRROR = repo / 'Meetings'
    sm.mirror('x.md', 'transcript')
    assert not (repo / 'Meetings/x.md').exists() and 'mirror skipped' in logged().splitlines()[-1], 'not ignored: skip'
    (repo / '.gitignore').write_text('*.md\n')
    sm.mirror('x.md', 'transcript')
    assert (repo / 'Meetings/x.md').read_text() == 'transcript' and stat.S_IMODE((repo / 'Meetings/x.md').stat().st_mode) == 0o600
    broken = t / 'broken-repo'; (broken / 'Meetings').mkdir(parents=True)
    (broken / '.git').write_text('gitdir: ' + str(t / 'nowhere') + '\n')  # git cannot check this folder (exit 128)
    sm.MIRROR = broken / 'Meetings'
    sm.mirror('y.md', 'transcript')
    assert not (broken / 'Meetings/y.md').exists() and 'mirror skipped' in logged().splitlines()[-1], 'git error: fail closed'
    plain = t / 'plain'; plain.mkdir(); sm.MIRROR = plain
    sm.mirror('z.md', 'transcript')
    assert (plain / 'z.md').read_text() == 'transcript', 'outside any git checkout: copy'
    print('PASS mirror: skipped when not ignored or git cannot check, written when ignored or outside git')

    # Reviewer follow-up: Claude sometimes bolds the two labels. Store them plain instead of rejecting the summary.
    for a, b in [('**Participants:**', '**My take:**'), ('**Participants**:', '**My take**:')]:
        bold = good.replace('Participants:', a, 1).replace('My take:', b, 1)
        assert not sm.valid(bold) and sm.tidy(bold) == good, (a, sm.tidy(bold))
    assert sm.tidy('## Summary\n\nx \u2014 y \u2013 z') == '## Summary\n\nx, y - z'
    assert sm.tidy(good.replace('My take: ship it.', 'My take: **ship it** now.')) == good.replace('ship it.', '**ship it** now.')
    print('PASS bold Participants and My take labels are stored plain')

    # Reviewer acceptance: redo never reads or sends a note over the 2 MB limit.
    big = notes / 'big.md'
    big.write_text(NOTE.replace('Complete.\n', 'x' * 2_000_001 + '\n\nComplete.\n'))
    big_before = big.read_text()
    called = t / 'claude-called'
    stub.write_text('#!' + sys.executable + f'\nimport pathlib\npathlib.Path({str(called)!r}).write_text("x")\nprint("{{}}")\n')
    r = redo('big.md')
    assert r.returncode == 1 and 'skipped' in r.stdout and not called.exists() and big.read_text() == big_before, r.stdout
    print('PASS redo skips notes over 2 MB without calling Claude')