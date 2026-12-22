const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {wslExecutable,nativeFile}=require('./desktop-platform');
const vendorRoot=nativeFile(__dirname,'vendor','trafilatura');
function available(){
 const wsl=wslExecutable();
 return !!wsl&&require('node:fs').existsSync(vendorRoot)&&require('node:fs').existsSync(wsl);
}
const execFileAsync=promisify(execFile);
const MAX_HTML=2*1024*1024,MAX_OUTPUT=512*1024;
const SCRIPT=String.raw`import ctypes, json, sys
sys.path.insert(0, '/opt/fieldwork-extractor')
lib=ctypes.CDLL('libseccomp.so.2')
lib.seccomp_init.argtypes=[ctypes.c_uint32];lib.seccomp_init.restype=ctypes.c_void_p
lib.seccomp_syscall_resolve_name.argtypes=[ctypes.c_char_p];lib.seccomp_syscall_resolve_name.restype=ctypes.c_int
lib.seccomp_rule_add.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.c_int,ctypes.c_uint];lib.seccomp_rule_add.restype=ctypes.c_int
lib.seccomp_load.argtypes=[ctypes.c_void_p];lib.seccomp_load.restype=ctypes.c_int
ctx=lib.seccomp_init(0x7fff0000)
if not ctx: raise SystemExit('Unable to initialize isolation filter')
for name in ('clone','clone3','fork','vfork','execve','execveat','socket','socketpair','connect','unshare','setns','ptrace','bpf','perf_event_open','keyctl','add_key','request_key','io_uring_setup','userfaultfd','mount','umount2','process_vm_readv','process_vm_writev','pidfd_getfd','open_by_handle_at','name_to_handle_at','fsopen','fsmount','move_mount','open_tree','mount_setattr'):
    number=lib.seccomp_syscall_resolve_name(name.encode())
    if number>=0 and lib.seccomp_rule_add(ctx,0x00050001,number,0)!=0: raise SystemExit('Unable to install isolation rule')
if lib.seccomp_load(ctx)!=0: raise SystemExit('Unable to load isolation filter')
import trafilatura
html=sys.stdin.buffer.read(2097153)
if len(html)>2097152: raise SystemExit('Page is too large to extract')
result=trafilatura.extract(html, output_format='json', with_metadata=True, include_comments=True, include_tables=True, include_links=False)
if result is None: print(json.dumps({'text':'','comments':''}))
else:
    data=json.loads(result)
    print(json.dumps({key:(data.get(key) or '') for key in ('title','author','date','sitename','text','comments')},ensure_ascii=False))
`;
let linuxVendorPromise;
async function vendorLocation(wsl){
 if(!linuxVendorPromise)linuxVendorPromise=execFileAsync(wsl,['-e','/usr/bin/wslpath','-a','-u',vendorRoot],{timeout:5000,windowsHide:true,maxBuffer:4096}).then(x=>x.stdout.trim()).catch(error=>{linuxVendorPromise=null;throw error;});
 return linuxVendorPromise;
}
async function extractArticle(html,{signal}={}){
 if(typeof html!=='string'||!html.trim()||Buffer.byteLength(html)>MAX_HTML)throw new Error('Page HTML must be under 2 MB.');
 if(signal?.aborted)throw new Error('Task stopped.');
 const wsl=wslExecutable();
 if(!wsl)throw new Error('The isolated article extractor currently requires Windows with WSL. Use the regular page reader.');
 let vendor;try{vendor=await vendorLocation(wsl);}catch{throw new Error('The local article extractor is unavailable. Use the regular page reader.');}
 const args=['-e','/usr/bin/timeout','--kill-after=2s','15s','/usr/bin/prlimit','--cpu=10','--as=805306368','--nproc=96','--nofile=64','--fsize=16777216','--','/usr/bin/bwrap','--unshare-all','--die-with-parent','--new-session','--clearenv','--ro-bind','/usr','/usr','--ro-bind','/lib','/lib','--ro-bind','/lib64','/lib64','--ro-bind','/bin','/bin','--dir','/opt','--ro-bind',vendor,'/opt/fieldwork-extractor','--proc','/proc','--dev','/dev','--size','67108864','--tmpfs','/tmp','--chdir','/tmp','--setenv','HOME','/tmp','--setenv','PATH','/usr/bin:/bin','--','/usr/bin/python3','-I','-B','-c',SCRIPT];
 return new Promise((resolve,reject)=>{
  const child=spawn(wsl,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});let out='',err='',bytes=0,settled=false,aborted=false;
  const timer=setTimeout(()=>{child.kill();finish(new Error('Article extraction timed out. Use the regular page reader.'));},20000);
  const abort=()=>{aborted=true;child.kill();};signal?.addEventListener('abort',abort,{once:true});
  function finish(error,value){if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);error?reject(error):resolve(value);}
  function collect(which,chunk){bytes+=chunk.length;if(bytes>MAX_OUTPUT){child.kill();return finish(new Error('Extracted article exceeded the size limit.'));}if(which==='out')out+=chunk.toString('utf8');else err+=chunk.toString('utf8');}
  child.stdout.on('data',x=>collect('out',x));child.stderr.on('data',x=>collect('err',x));child.stdin.on('error',()=>{});child.on('error',()=>finish(new Error('The isolated article extractor could not start. Use the regular page reader.')));child.on('close',code=>{if(aborted)return finish(new Error('Task stopped.'));if(code!==0)return finish(new Error(`Article extraction failed (${code}): ${err.trim().slice(-400)||'dependency or isolation unavailable'}. Use the regular page reader.`));try{finish(null,JSON.parse(out));}catch{finish(new Error('Article extraction returned invalid data. Use the regular page reader.'));}});child.stdin.end(html,'utf8');if(signal?.aborted)abort();
 });
}
module.exports={extractArticle,MAX_HTML,available};
