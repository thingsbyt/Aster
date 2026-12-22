'use strict';
// Reproducible offline training. No profile, telemetry, user text or network.
const {scan,FLAGS,score}=require('../credential-context');
const positive=[
 'my {p} is ~','~ is the {p}','for the {p} try ~','my email {p} ~','{p} = ~','use ~ for my {p}','the {p} we need is ~','use my {p} ~',
 'please login with ~','to sign in enter ~','~ gets you into my account','type ~ into the keypad','you can unlock it with ~','the bank texted ~','sent me ~ for verification','our security code ~','key in ~ to authenticate','try ~ at the door','my wifi is ~','here is ~ for login','access code ~','it sent ~ to me','the code they emailed is ~','the one time code is ~','door combination ~','here are my creds ~'
];
const negative=[
 'we need 8 {p} characters','is 12 a minimum for the {p}','give me 5 {p} policies','our {p} failed 3 times','how do I reset the {p} on port 9000','do I need a {p} to read 3 files','about my {p} in 2021',
 'pass 7 to that function','pass through gate 36','pass me 6 pies','my boarding pass is ~','my coupon code is ~','password strength rules 2025','my key is in the car','my wifi is slow on 5ghz','pin 6 photos','the server sent a 403 response','sent the report on 2024-04-06','verification takes 30 seconds','my code is 20 lines long','my project is ~','my total is ~','my status is ~','my login failed yesterday','my access is denied','show the 2fa setup guide','send me 2 login examples','how do I verify 2 documents','code a 3d model','build an app with 2 login pages','open a bank account in 2027','my wifi uses 5 GHz','account number 4 in this list','1000 token budget','please save 45 tokens','my zip code is ~','unlock all 4 achievements','security update 2025','use a 6 digit code','the secret is in chapter 7','implement login using oauth2','pin the first 3 results','use a 32-byte key','rate the login 9/10','access the top 4 sites','what is a good password for a 9 year old','my goal is 120 units'
];
function rows(){
 const data=[];
 for(const [y,list] of [[1,positive],[0,negative]])for(const s of list)
 for(const label of s.includes('{p}')?['pin','pw','verification code','pass','token','password']:[''])
 for(const x of s.includes('~')?['739206','Fable8%Ice','"dawn kite"','coral']:['']){
  const candidates=[];
  scan(s.replace('{p}',label).replace('~',x),o=>{if(o.flags)candidates.push(o.flags);});
  // Use a single example per sentence, selecting the explicit relationship.
  const priority=f=>+f.value*4+f.called*2+f.digits+f.near;
  candidates.sort((a,b)=>priority(b)-priority(a));
  if(candidates.length)data.push([candidates[0],y]);
 }
 return data;
}
function train(){
 const data=rows(),w=Array(FLAGS.length+1).fill(0);
 const n=data.filter(x=>x[1]).length;
 for(let epoch=0;epoch<480;epoch++){
  const g=w.map(x=>-x*.002);
  for(const [f,y] of data){
   const d=(y-1/(1+Math.exp(-score(f,w))))/(y?n:data.length-n);
   g[0]+=d;
   FLAGS.forEach((k,i)=>{if(f[k])g[i+1]+=d;});
  }
  w.forEach((v,i)=>w[i]=v+g[i]*.55);
 }
 return w.map(x=>+x.toFixed(6));
}
if(require.main===module){
 const path=require('node:path').join(__dirname,'..','credential-weights.json');
 require('node:fs').writeFileSync(path,JSON.stringify(train())+'\n');
 console.log('Synthetic training rows',rows().length);
}
module.exports={train,rows};
