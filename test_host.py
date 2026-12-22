import subprocess, json, struct, sys, base64, wave, tempfile, pathlib, os
from pathlib import Path
root=Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as t:
 def start():
  return subprocess.Popen([sys.executable,str(root/'host.py')], stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=dict(os.environ,HOME=t,HM_CONFIG=str(Path(t)/'no-config.json')))
 def ask(**args):
  b=json.dumps(args).encode();p.stdin.write(struct.pack('<I',len(b))+b);p.stdin.flush();n=struct.unpack('<I',p.stdout.read(4))[0];return json.loads(p.stdout.read(n))
 p=start();assert 'error' in ask(op='start',consent=False);p.wait(timeout=5)
 p=start();assert 'error' in ask(op='audio',data='');p.wait(timeout=5)
 p=start();assert ask(op='start',consent=True,lang='en',title='Abandoned')['ready'];p.stdin.close();p.wait(timeout=5)
 assert not list(Path(t).rglob('*.md')), 'abandoned start left a note'
 p=start();assert ask(op='start',consent=True,lang='en',title='../../Test [[unsafe]]')['ready']
 with wave.open(sys.argv[1]) as w: data=base64.b64encode(w.readframes(w.getnframes())).decode()
 assert ask(op='audio',data=data)['ok'];assert ask(op='end')['done'];p.wait(timeout=5)
 files=list(Path(t).rglob('*.md'));assert len(files)==1;note=files[0];text=note.read_text();print(text[:700]);assert 'budget' in text.lower() and '[[unsafe]]' not in text and 'Complete' in text;assert note.stat().st_mode&0o077==0
 assert not list(Path(t).rglob('*.wav'));print('PASS native host')
 def run(title, speakers=None, me=None):
  global p
  p=start();assert ask(op='start',consent=True,lang='en',title=title)['ready']
  t0=1797800000000
  if speakers is not None: assert ask(op='speakers',events=[dict(t=t0+dt,who=w) for dt,w in speakers])['noted']
  assert ask(op='audio',data=data,t0=t0,me=me)['ok'];assert ask(op='end')['done'];p.wait(timeout=5)
  return next(f for f in Path(t).rglob('*.md') if title in f.name).read_text()
 text=run('Caption', speakers=[(800,'Jordan Lee'),(2500,'Jordan Lee')])
 assert '**00:00 Jordan Lee:** We agreed' in text, text
 text=run('Mine', me=[1]*9)
 assert '**00:00 Me:** We agreed' in text, text
 text=run('You', speakers=[(1000,'You')])
 assert '**00:00 Me:** We agreed' in text, text
 text=run('Unknown', speakers=[(60000,'Later Person')])
 assert '**00:00** We agreed' in text, text
 text=run('Injected', speakers=[(900,'**Evil** [[x]]')])
 assert '[[' not in text and '**Evil' not in text, text
 print('PASS speaker labels')
 import datetime
 def one(**args):
  global p
  p=start();r=ask(**args);p.wait(timeout=5);return r
 vault=note.parent
 today=datetime.date.today();monday=today-datetime.timedelta(days=today.weekday())
 week=one(op='meetings',week=monday.isoformat())['meetings']
 assert len(week)==len(list(vault.glob('*.md')))==6 and all(m['status']=='pending' for m in week), week
 assert [m['file'] for m in week]==sorted((m['file'] for m in week),reverse=True), 'newest first'
 assert {m['title'] for m in week}>={'Caption','Mine'} and all(m['day']==today.isoformat() for m in week)
 assert one(op='meetings',week=(monday-datetime.timedelta(days=7)).isoformat())['meetings']==[]
 name=next(m['file'] for m in week if m['title']=='Caption')
 n=one(op='summary',file=name)['note'];assert n['status']=='pending' and 'summary' not in n, n
 body='## Summary\n\n- Shipping agreed.\n\n### Action items\n\n- [ ] Jordan: ship'
 f=vault/name;f.write_text(f.read_text().replace('\n## Transcript\n','\n'+body+'\n\n## Transcript\n',1))
 n=one(op='summary',file=name)['note'];assert n['status']=='summary' and n['summary']==body and n['title']=='Caption', n
 (vault/(today.strftime('%Y-%m-%d')+' 23.59.00 Quiet abcdef.md')).write_text('# Quiet\n\n## Transcript\n\nNo speech recognized.\n')
 outside=Path(t)/'secret.md';outside.write_text('## Summary\n\nprivate\n')
 (vault/(today.strftime('%Y-%m-%d')+' 23.58.00 Link abcdef.md')).symlink_to(outside)
 week=one(op='meetings',week=monday.isoformat())['meetings']
 assert next(m for m in week if m['title']=='Quiet')['status']=='empty' and not any(m['title']=='Link' for m in week)
 for bad in [today.strftime('%Y-%m-%d')+' 23.58.00 Link abcdef.md','../secret.md','2026-01-01 10.00.00 a/../../../secret abcdef.md','secret.md',5,None]:
  assert 'error' in one(op='summary',file=bad), bad
 for bad in ['2026-13-40','../x','',None]:
  assert 'error' in one(op='meetings',week=bad), bad
 print('PASS meetings list and summary reads, traversal and symlinks refused')
 assert all(m['minutes']==0 and m['estimated'] is False for m in week if m['title']!='Quiet'), week
 assert 'Duration: 0 min.\n\nComplete.\n' in f.read_text(), 'duration line goes right before Complete.'
 old=today.strftime('%Y-%m-%d')+' 08.00.00 Older abcdef.md'
 (vault/old).write_text('# Older\n\n## Transcript\n\n**00:00 A:** hi\n\n**52:45 B:** bye\n\n## Possible actions (review)\n\n- **59:59 B:** will do\n\nComplete.\n')
 n=one(op='summary',file=old)['note'];assert (n['minutes'],n['estimated'])==(53,True), n
 n=next(m for m in one(op='meetings',week=monday.isoformat())['meetings'] if m['title']=='Quiet')
 assert (n['minutes'],n['estimated'])==(None,False), n
 print('PASS duration recorded at stop, estimated for older notes')
 assert vault==Path(t)/'Documents/ObsidianVault/Meetings', vault
 assert one(op='config')=={'vault_name':'ObsidianVault','notes_folder':'Meetings'}
 cfg=Path(t)/'cfg.json';cfg.write_text(json.dumps({'vault':str(Path(t)/'Elsewhere'),'vault_name':'Team Vault','notes_folder':'Notes/Calls'}))
 p=subprocess.Popen([sys.executable,str(root/'host.py')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=dict(os.environ,HOME=t,HM_CONFIG=str(cfg)))
 assert ask(op='config')=={'vault_name':'Team Vault','notes_folder':'Notes/Calls'};p.wait(timeout=5)
 p=subprocess.Popen([sys.executable,str(root/'host.py')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=dict(os.environ,HOME=t,HM_CONFIG=str(cfg)))
 assert ask(op='start',consent=True,lang='en',title='Configured')['ready'];p.stdin.close();p.wait(timeout=5)
 assert (Path(t)/'Elsewhere/Notes/Calls').is_dir() and not list((Path(t)/'Elsewhere').rglob('*.md')), 'notes go to the configured folder'
 cfg.write_text(json.dumps({'vault_path_typo':'x'}))
 p=subprocess.Popen([sys.executable,str(root/'host.py')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=dict(os.environ,HOME=t,HM_CONFIG=str(cfg)))
 p.stdin.close();assert p.wait(timeout=5)!=0, 'unknown config keys must fail loudly'
 print('PASS config: defaults, custom vault and folder, unknown keys rejected')