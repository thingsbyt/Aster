const {wslExecutable}=require('./desktop-platform');
const NO_PYTHON='This desktop has no isolated WSL Python runner. Use the built-in worksheet, document and file tools instead.';
const {spawn}=require('node:child_process');
// Bound both temporary snippets and workspaces per process.
// RLIMIT_AS limits virtual address space without preallocating WSL memory.
const PYTHON_LIMITS=Object.freeze({
  addressSpaceBytes:4*1024**3,
  cpuSeconds:120,
  wallSeconds:180,
  killGraceSeconds:2,
  hostMarginSeconds:8
});
const HOST_TIMEOUT_MS=(PYTHON_LIMITS.wallSeconds+PYTHON_LIMITS.killGraceSeconds+PYTHON_LIMITS.hostMarginSeconds)*1000;
const PYTHON_LIMIT_DESCRIPTION=[
  (PYTHON_LIMITS.addressSpaceBytes/1024**3)+' GiB address space',
  PYTHON_LIMITS.cpuSeconds+' seconds of CPU time',
  PYTHON_LIMITS.wallSeconds+' seconds elapsed'
].join(', ');
const CODE_LIMIT=50000;
const OUTPUT_LIMIT=64000;
const EXTENDED_INPUT_LIMIT=14*1024*1024;
const EXTENDED_OUTPUT_LIMIT=14*1024*1024;
const BOOTSTRAP=`import ctypes, sys
code = sys.stdin.read()
lib = ctypes.CDLL('libseccomp.so.2')
lib.seccomp_init.argtypes = [ctypes.c_uint32]
lib.seccomp_init.restype = ctypes.c_void_p
lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
lib.seccomp_syscall_resolve_name.restype = ctypes.c_int
lib.seccomp_rule_add.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint]
lib.seccomp_rule_add.restype = ctypes.c_int
lib.seccomp_load.argtypes = [ctypes.c_void_p]
lib.seccomp_load.restype = ctypes.c_int
ctx = lib.seccomp_init(0x7fff0000)
if not ctx: raise SystemExit('Sandbox filter could not be initialized')
for name in ('clone','clone3','fork','vfork','execve','execveat','socket','socketpair','connect','unshare','setns','ptrace','bpf','perf_event_open','keyctl','add_key','request_key','io_uring_setup','userfaultfd','mount','umount2','process_vm_readv','process_vm_writev','pidfd_getfd','open_by_handle_at','name_to_handle_at','fsopen','fsmount','move_mount','open_tree','mount_setattr'):
    number = lib.seccomp_syscall_resolve_name(name.encode())
    if number >= 0 and lib.seccomp_rule_add(ctx, 0x00050001, number, 0) != 0: raise SystemExit('Sandbox filter rule failed: ' + name)
if lib.seccomp_load(ctx) != 0: raise SystemExit('Sandbox filter could not be installed')
exec(compile(code, '<fieldwork>', 'exec'), {'__name__':'__main__'})
`;
function runPython(code,{signal,extended=false}={}){
  if(typeof code!=='string'||!code.trim())throw new Error('Provide non-empty Python code.');
  const inputLimit=extended?EXTENDED_INPUT_LIMIT:CODE_LIMIT;
  if(Buffer.byteLength(code)>inputLimit){
    if(extended)throw new Error(`Sandbox workspace payload exceeds the ${Math.round(EXTENDED_INPUT_LIMIT/(1024*1024))} MB transfer limit. Delete unused sandbox files with sandbox(action="delete", path=...) and retry.`);
    throw new Error('Provide Python code under 50 KB.');
  }
  const executable=wslExecutable(process.platform,process.env);
  if(!executable)throw new Error(NO_PYTHON);
  if(signal?.aborted)throw new Error('Task stopped.');
  // RLIMIT_NPROC counts all processes belonging to the WSL user, not just this
  // runner. Leave headroom for Strata; seccomp still denies process creation.
  const args=['-e','/usr/bin/timeout','--kill-after='+PYTHON_LIMITS.killGraceSeconds+'s',PYTHON_LIMITS.wallSeconds+'s','/usr/bin/prlimit','--cpu='+PYTHON_LIMITS.cpuSeconds,'--as='+PYTHON_LIMITS.addressSpaceBytes,'--nproc=512','--nofile=64','--fsize=16777216','--','/usr/bin/bwrap','--unshare-all','--die-with-parent','--new-session','--clearenv','--ro-bind','/usr','/usr','--ro-bind','/lib','/lib','--ro-bind','/lib64','/lib64','--ro-bind','/bin','/bin','--proc','/proc','--dev','/dev','--size','67108864','--tmpfs','/tmp','--chdir','/tmp','--setenv','HOME','/tmp','--setenv','PATH','/usr/bin:/bin','--','/usr/bin/python3','-I','-B','-c',BOOTSTRAP];
  const outputLimit=extended?EXTENDED_OUTPUT_LIMIT:OUTPUT_LIMIT;
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});let stdout='',stderr='',bytes=0,settled=false,aborted=false;
    const timer=setTimeout(()=>{finish(new Error('The sandbox timed out while waiting for WSL. Limits per run include '+PYTHON_LIMIT_DESCRIPTION+'.'));child.kill();},HOST_TIMEOUT_MS);
    const abort=()=>{aborted=true;child.kill();};signal?.addEventListener('abort',abort,{once:true});
    function finish(err,result){if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);if(err)reject(err);else resolve(result);}
    function collect(target,chunk){bytes+=chunk.length;if(bytes>outputLimit){child.kill();finish(new Error(extended?`The sandbox workspace output exceeded the ${Math.round(EXTENDED_OUTPUT_LIMIT/(1024*1024))} MB transfer limit. Reduce file sizes or delete unused sandbox files.`:'The program exceeded its output limit.'));return;}if(target==='out')stdout+=chunk.toString('utf8');else stderr+=chunk.toString('utf8');}
    child.stdout.on('data',chunk=>collect('out',chunk));child.stderr.on('data',chunk=>collect('err',chunk));child.stdin.on('error',()=>{});child.on('error',e=>finish(new Error(`The WSL sandbox could not start: ${e.message}`)));child.on('close',code=>aborted?finish(new Error('Task stopped.')):finish(null,{exitCode:code,stdout,stderr}));child.stdin.end(code);
  });
}

const SANDBOX_PROBE_MODULES=Object.freeze(['numpy','scipy','pandas','matplotlib','PIL','sympy','svgwrite','reportlab','openpyxl']);
const PYTHON_CAPABILITY_PROBE_CODE=`import importlib.util, json, sys
mods = ${JSON.stringify(SANDBOX_PROBE_MODULES)}
installed = [m for m in mods if importlib.util.find_spec(m) is not None]
missing = [m for m in mods if m not in installed]
print("FIELDWORK_PY_CAPS:" + json.dumps({"pythonVersion": sys.version.split()[0], "installed": installed, "missing": missing}))
`;
let cachedPythonCapabilities=null;
let inFlightPythonProbe=null;

function parsePythonProbeOutput(stdout){
  const lines=String(stdout||'').split(/\r?\n/);
  const line=lines.findLast(l=>l.startsWith('FIELDWORK_PY_CAPS:'));
  if(!line)return null;
  try{
    const raw=JSON.parse(line.slice('FIELDWORK_PY_CAPS:'.length));
    const version=typeof raw.pythonVersion==='string'?raw.pythonVersion.replace(/[^0-9A-Za-z._-]/g,'').slice(0,24):'';
    const allowed=new Set(SANDBOX_PROBE_MODULES);
    const installed=Array.isArray(raw.installed)?raw.installed.filter(m=>typeof m==='string'&&allowed.has(m)):[];
    const missing=Array.isArray(raw.missing)?raw.missing.filter(m=>typeof m==='string'&&allowed.has(m)&&!installed.includes(m)):SANDBOX_PROBE_MODULES.filter(m=>!installed.includes(m));
    return {probed:true,pythonVersion:version||null,installed,missing};
  }catch{return null;}
}

function formatPythonCapabilities(caps){
  if(caps?.unavailable===true)return NO_PYTHON;
  return describePython(caps)+' Limits per run include '+PYTHON_LIMIT_DESCRIPTION+'.';
}
function describePython(caps){
  if(caps&&caps.probed){
    const ver=caps.pythonVersion?`Python ${caps.pythonVersion}`:'Python 3';
    const installed=Array.isArray(caps.installed)?caps.installed:[];
    const missing=Array.isArray(caps.missing)?caps.missing:[];
    if(installed.length>0){
      const missingPart=missing.length?`; missing: ${missing.join(', ')}`:'';
      return `Sandbox ${ver} (offline, no pip): installed: ${installed.join(', ')}${missingPart}; preview charts via sandbox(action="preview") + view_page.`;
    }
    return `Sandbox ${ver} (offline, no pip): stdlib only (no ${missing.join(', ')}); emit crisp SVG or pure-Python PNG and inspect via sandbox(action="preview") + view_page.`;
  }
  return 'Sandbox Python is offline (no pip/subprocess); check optional libs with find_spec and inspect charts via sandbox(action="preview") + view_page.';
}

function getCachedPythonCapabilities(){
  return cachedPythonCapabilities;
}

function resetPythonCapabilitiesCache(){
  cachedPythonCapabilities=null;
  inFlightPythonProbe=null;
}

async function probePythonCapabilities({force=false,runner=runPython,timeoutMs=4000}={}){
  if(runner===runPython&&!wslExecutable(process.platform,process.env)){
    cachedPythonCapabilities={probed:false,unavailable:true,pythonVersion:null,installed:[],missing:[...SANDBOX_PROBE_MODULES],summary:NO_PYTHON};
    return cachedPythonCapabilities;
  }
  if(!force&&cachedPythonCapabilities)return cachedPythonCapabilities;
  if(!force&&inFlightPythonProbe)return inFlightPythonProbe;
  const fallback={probed:false,pythonVersion:null,installed:[],missing:[...SANDBOX_PROBE_MODULES],summary:formatPythonCapabilities(null)};
  const p=(async()=>{
    const ac=new AbortController();
    const timer=setTimeout(()=>ac.abort(),Math.max(500,Number(timeoutMs)||4000));
    try{
      const res=await runner(PYTHON_CAPABILITY_PROBE_CODE,{signal:ac.signal});
      const parsed=res&&res.exitCode===0?parsePythonProbeOutput(res.stdout):null;
      if(parsed){
        const full={...parsed,summary:formatPythonCapabilities(parsed)};
        cachedPythonCapabilities=full;
        return full;
      }
      cachedPythonCapabilities=fallback;
      return fallback;
    }catch{
      cachedPythonCapabilities=fallback;
      return fallback;
    }finally{
      clearTimeout(timer);
      inFlightPythonProbe=null;
    }
  })();
  inFlightPythonProbe=p;
  return p;
}

module.exports={
  NO_PYTHON,PYTHON_LIMITS,PYTHON_LIMIT_DESCRIPTION,HOST_TIMEOUT_MS,
  runPython,
  CODE_LIMIT,
  OUTPUT_LIMIT,
  EXTENDED_INPUT_LIMIT,
  EXTENDED_OUTPUT_LIMIT,
  SANDBOX_PROBE_MODULES,
  parsePythonProbeOutput,
  formatPythonCapabilities,
  probePythonCapabilities,
  getCachedPythonCapabilities,
  resetPythonCapabilitiesCache
};
