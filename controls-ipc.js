'use strict';
const fs=require('node:fs/promises');
const {verifyPartridge}=require('./unit-partridge');
const {evidence}=require('./cartridge-seal');
const {LUMEN_BRAND}=require('./lumen-brand');

function registerControls({trusted,ipcMain,dialog,win,shield,port,lab,habitat,settings,busy,progress=()=>null}){
  let pending=null;
  function status(){
    const s=settings(),p=habitat.passport,d=habitat.director,g=habitat.evaluateGraduation();
    return {appVersion:LUMEN_BRAND.version,privacy:{...shield.snapshot(),tracking:s.trackerBlocking!==false,signals:s.privacySignals!==false},
      routing:{map:[],skills:[]},
      defender:{id:p.thing_id,lineage:p.lineage_id,generation:p.generation,valid:p.verifyChain(),mode:habitat.mode,
        observed:habitat.development.observedEpisodes,summary:g.summary,quarantined:!!habitat.guardian?.quarantined,
        stage:habitat.evaluateTurchinStage().stage,auto:habitat.partridge.lifetimeAutoUpgrades,
        scored:d?.totalScoredEpisodes||0,verified:d?.totalVerifiedZeroDriftEpisodes||0,
        portable:evidence(lab.snapshot().groups).length,suggestions:Object.keys(lab.data.suggestions||{}).length}};
  }
  ipcMain.handle('aster-controls',async(e,action,param={})=>{
    trusted(e);
    if(action==='status')return status();
    if(action==='progress')return progress();
    if(action==='portrait'||action==='export-view'){
      const data=require('./defender-view').portrait(habitat);
      data.automatic=shield.options.graduate&&lab.data.mode==='adaptive';
      if(action==='portrait')return data;
      const picked=await dialog.showSaveDialog(win,{title:'Save a private Defender snapshot',defaultPath:'Aster_Defender.html',
        filters:[{name:'Offline HTML',extensions:['html']}],properties:['showOverwriteConfirmation']});
      if(picked.canceled||!picked.filePath)return false;
      const html=await require('./defender-report').reportHtml(data);
      await fs.writeFile(picked.filePath,html,'utf8');
      return true;
    }
    if(action==='filters'){await shield.refresh(true);return status();}
    if(action==='option'){await shield.configure(param.name,param.value);return status();}
    if(action==='scan'||action==='route')throw Error('Adapter routing is not available.');
    if(busy())throw Error('Wait for the current task or connection to finish.');
    
    if(action==='clear-hints'){await lab.clearSuggestions();return status();}
    if(action==='inspect'){
      pending=null;
      const picked=await dialog.showOpenDialog(win,{title:'Inspect a Partridge cartridge',properties:['openFile'],filters:[{name:'Partridge',extensions:['json']}]});
      if(picked.canceled||!picked.filePaths?.length)return null;
      const file=picked.filePaths[0],max=4*1024*1024;
      if((await fs.stat(file)).size>max)throw Error('Cartridge exceeds 4 MB.');
      const raw=await fs.readFile(file);
      if(raw.length>max)throw Error('Cartridge exceeds 4 MB.');
      const check=verifyPartridge(raw.toString('utf8'));
      if(!check.ok)throw Error(check.errors.slice(0,2).join(' '));
      pending=check.bundle;
      return {id:check.summary.thing_id,generation:check.summary.generation,seal:check.summary.seal,
        lineage:check.summary.lineage,lessons:check.summary.lessons,rules:check.summary.adapterRules,
        strategies:check.bundle.relay?.strategies||[],warnings:check.warnings};
    }
    if(action==='try'){
      if(!pending?.seal||pending.seal.id!==param.id)throw Error('Inspect this signed cartridge again.');
      const file=pending;pending=null;await lab.suggest(file);return status();
    }
    throw Error('Unknown control.');
  });
}
module.exports={registerControls};
