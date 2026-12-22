#!/opt/homebrew/bin/python3
import base64, hashlib, json, os, subprocess, sys
from pathlib import Path
root=Path(__file__).resolve().parent
os.umask(0o077)
key=json.loads((root/'extension/manifest.json').read_text())['key']
extid=''.join(chr(97+int(x,16)) for x in hashlib.sha256(base64.b64decode(key)).hexdigest()[:32])
name='local.hermes.meet'
config=Path.home()/'Library/Application Support/Google/Chrome/NativeMessagingHosts'/(name+'.json')
model=root/'ggml-base.bin'
if not model.exists():
    subprocess.run(['curl','-fLsS','--max-time','300','https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin?download=true','-o',str(model.with_suffix('.part'))], check=True)
    model.with_suffix('.part').rename(model)
if hashlib.sha256(model.read_bytes()).hexdigest()!='60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe':
    sys.exit('Model verification failed.')
if not os.access('/opt/homebrew/bin/whisper-cli',os.X_OK):sys.exit('Install whisper-cpp with Homebrew first.')
host=root/'host.py';host.chmod(0o700)
info={'name':name,'description':'Local meeting transcript writer','type':'stdio','path':str(host),'allowed_origins':['chrome-extension://'+extid+'/']}
config.parent.mkdir(parents=True,exist_ok=True)
if config.exists():
    if json.loads(config.read_text())!=info:sys.exit('Another registration exists. No changes made to it.')
else:
    with config.open('x') as out: json.dump(info,out)
if json.loads(config.read_text())!=info:sys.exit('Registration verification failed.')
print('Verified helper:',extid, '\nLoad unpacked:',root/'extension')
