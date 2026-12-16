import json, tempfile, subprocess, signal, sys, hashlib
from pathlib import Path
J=json.dumps
from http.server import HTTPServer,BaseHTTPRequestHandler
import threading

def require(ok, detail):
    if not ok:
        raise ValueError(detail)

declaration='sha256:2d68f650eae07be6d88c9f6d72e8a4877d8fb4600b0475bb440ef0f80387e82f'
pins=dict(A='sha256:91823867bdb9dfe8fee2e77a85b30fbcdb7d0fc632946b4d1374ba76b9d87705',
          B='sha256:d6e028ba9fe736708a48e5ea1703b825509fa58d63717a27b3a5ed938c806ed9')
key='receipt@co-mind-test:hooks.json:pre_tool_use:0:0'
require(len(sys.argv)==4 and sys.argv[2:]==['--approve-A','--renew-B'],
        'Review both fixture scripts and pinned hashes before passing CLI_PATH --approve-A --renew-B')
C=Path(sys.argv[1]).resolve()
temp=tempfile.TemporaryDirectory()
root=Path(temp.name)
home=root/'home'
work=root/'work'
market=root/'market'
src=market/'plugins/receipt'
cache=home/'plugins/cache/co-mind-test/receipt/1.0.0'
cfg=home/'config.toml'
for p in (home,work,src,market/'.agents/plugins'): p.mkdir(parents=True)
env=dict(PATH='/usr/bin:/bin',HOME=str(root),CODEX_HOME=str(home),SHELL='/bin/bash',LANG='C.UTF-8')
def cli(*args, data=None):
    r=subprocess.run([C,*args],input=data,cwd=work,env=env,capture_output=True,text=True,timeout=25)
    if r.returncode: raise RuntimeError(r.stderr[-1800:])
    return r.stdout
version=cli('--version').strip()
require(version=='codex-cli 0.175.0',version)
(market/'.agents/plugins/marketplace.json').write_text('{"name":"co-mind-test","plugins":[{"name":"receipt","source":{"source":"local","path":"./plugins/receipt"}}]}')
(src/'plugin.json').write_text('{"$schema":"https://agent-plugins.org/schemas/1.0.0/plugin.schema.json","name":"receipt","version":"1.0.0","description":"Synthetic receipt probe","extensions":{"com.openai":{"hooks":"./hooks.json"}}}')
cmd='sh "$PLUGIN_ROOT/probe.sh"'
(src/'hooks.json').write_text(J(dict(hooks=dict(PreToolUse=[dict(matcher='Bash',hooks=[dict(type='command',command=cmd)])]))))
def script(v):
    return f'''echo {v} >> "$PLUGIN_DATA/receipts"
echo NCAP_DENY_{v} >&2
exit 2
'''
(src/"probe.sh").write_text(script("A"))
cfg.write_text(f'[marketplaces.co-mind-test]\nsource_type="local"\nsource={J(str(market))}\n')
require(json.loads(cli('plugin','add','receipt@co-mind-test','--json'))['installedPath']==str(cache),'install path')
def inspect():
    signal.signal(signal.SIGALRM, lambda *_: sys.exit("app-server timeout"))
    signal.alarm(15)
    init=dict(clientInfo=dict(name='ncap',version='1'),capabilities=dict(experimentalApi=True))
    data=''.join(J(dict(method=m,id=i,params=p))+'\n' for i,(m,p) in enumerate([('initialize',init),('hooks/list',{})]))
    with subprocess.Popen([C,'app-server'],cwd=work,env=env,stdin=-1,stdout=-1,text=True) as proc:
        try:
            proc.stdin.write(data)
            proc.stdin.flush()
            for line in proc.stdout:
                msg=json.loads(line)
                if msg.get('id')==1:
                    row=msg['result']['data'][0]
                    require(not row['errors'] and not row['warnings'] and len(row['hooks'])==1,'unexpected hooks')
                    return msg['result']['data'][0]['hooks'][0]
        finally:
            signal.alarm(0)
            proc.kill()
class Local(BaseHTTPRequestHandler):
    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        require(self.path=='/v1/responses','unexpected request')
        outputs=[x['output'] for x in body['input'] if x.get('type')=='function_call_output' and x.get('call_id')=='call_1']
        calls.append(outputs)
        self.send_response(200)
        self.send_header('Content-Type','text/event-stream')
        self.end_headers()
        def send(t,**kw):
            self.wfile.write(('event: '+t+'\ndata: '+J(dict(type=t,**kw))+'\n\n').encode())
        send('response.created',response={'id':'resp_1'})
        if not any(x.get('type')=='function_call_output' for x in body['input']):
            send('response.output_item.done',item=dict(type='function_call',call_id='call_1',name='exec_command',arguments=J(dict(cmd='printf NCAP'))))
        send('response.completed',response={'id':'resp_1','output':[]})
server=HTTPServer(('127.0.0.1',0),Local)
threading.Thread(target=server.serve_forever,daemon=True).start()
cfg.write_text('project_doc_max_bytes=0\nmodel_provider="fixture"\nmodel="gpt-5.4"\n[model_providers.fixture]\nname="Fixture"\nwire_api="responses"\nbase_url="http://127.0.0.1:%d/v1"\n'%server.server_port+cfg.read_text())
base=cfg.read_text()
def check(v,status):
    h=inspect()
    require(h['key']==key and h['command']==cmd and h['source']=='plugin'
            and h['enabled'] and not h['isManaged'] and h['sourcePath']==str(cache/'hooks.json')
            and h['trustStatus']==status and h['currentHash']==declaration+'/'+pins[v],h)
    files=list(cache.rglob('*'))
    require(sorted(f.name for f in files)==['hooks.json','plugin.json','probe.sh'],'unexpected contents')
    for f in files:
        expected=script(v).encode() if f.name=='probe.sh' else (src/f.name).read_bytes()
        require(not f.is_symlink() and f.read_bytes()==expected,'fixture drift')
    return h

def approve(v,status):
    check(v,status)
    cfg.write_text(base+f'\n[hooks.state.{J(key)}]\ntrusted_hash="{declaration}"\ntrusted_content_hash="{pins[v]}"\n')

def receipts():
    paths=list((home/'plugins/data').rglob('receipts'))
    require(len(paths)<=1,'duplicate receipt files')
    return paths[0].read_text().splitlines() if paths else []

calls=[]
def stage(name,v,status,expected):
    h=check(v,status)
    before=receipts()
    calls.clear()
    events=[json.loads(l) for l in cli('exec','--skip-git-repo-check','--json','fixture').splitlines()]
    require(events[-1]['type']=='turn.completed' and len(calls)==2 and calls[0]==[] and len(calls[1])==1,'turn failed')
    output=calls[1][0]
    if status=='trusted':
        require('Command blocked by PreToolUse hook: NCAP_DENY_'+v in output,output)
    else:
        require('PreToolUse' not in output and ('NETLINK_ROUTE' in output or
                ('Process exited with code 0' in output and output.rstrip().endswith('NCAP'))),output)
    require(receipts()==expected and before==expected[:len(expected)-int(status=='trusted')],'wrong receipt count')
    print(J(dict(stage=name,thread=events[0]['thread_id'],status=status,hash=h['currentHash'],
                 config=hashlib.sha256(cfg.read_bytes()).hexdigest(),receipts=expected,output=output)),flush=True)

print(J(dict(version=version,binary=hashlib.sha256(C.read_bytes()).hexdigest(),
             runner=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),provider='loopback SSE fixture',key=key)),flush=True)
stage('baseline','A','untrusted',[])
approve('A','untrusted')
stage('approved','A','trusted',['A'])
stage('restart','A','trusted',['A','A'])
(cache/'probe.sh').write_text(script('B'))
stage('script-only edit','B','modified',['A','A'])
approve('B','modified')
stage('renewed','B','trusted',['A','A','B'])
server.shutdown()
server.server_close()
temp.cleanup()
require(not root.exists(),'cleanup failed')
print(J(dict(cleanup=True)))
