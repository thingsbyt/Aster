'use strict';
// Separate synthetic evaluation. No files, requests, real accounts or prompts.
// Report misses as numbered templates only. Balance here is artificial.
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const test=boundary(new SecretVault({safeStorage:{isEncryptionAvailable:()=>true}}));
const challenge=[
 'hey my pass is @ can you keep it','my PASS is @ :)','the bank pin is @','put @ into the login dialog','@ is my password for this site',
 'my app passcode is @','the new passphrase is @','my wifi key is @','pls sign in with @','my password for the portal is @',
 'i use @ to sign in','can you enter @ to unlock this','my pwd = @','the pass for my wifi is @','our FTP password is @',
 'my pword is @','my pAss is "@".','my p a s s is @','my pa\u200dss is @','my psasword is @',
 'that door combination is @','my pa55word is @','the router password is @','my card pin is @','my security answer is @',
 'for login use @','wifi sifrem @','my wi-fi password: @','p@ssword is @','the code for entry is @',
 'my new pin\nis @','remember my login password @','my password was @ last month','can you put @ in the password box',
 'the secret key is @','my sIFREM is @','set my password to @','my passphrase: @','my email pw = @','@ is the password'
];
const positives=challenge.flatMap(x=>['4809','381426','Haze8!Vale','evergreen'].map(v=>x.replace(/(?<!\w)@(?!\w)/g,v)));
positives.push('the six digit code they sent me was 784103','they texted me 749283','two factor code: 945615',
 'my verification number is 900128','enter 661033 as my otp','to confirm, use my code 810758','login code 817235',
 'my one time pin is 760193','my door code is 5062','the number for 2fa is 392411','pass 0389',
 'authenticator code 776 119','the passcode on my ipad is 819420','api_key="local-only-example"','451982 is the otp',
 'my pass is 9180, did you catch that?', 'my email password is "six gold stars"','the pass is ०८३६','pass:0894','my pin is ０７１５');
const negatives=[
 'print out my boarding pass for flight 803','please send me the game pass link','what counts as a passing grade?','how do I pass a parameter in JS?',
 'my pass is still valid','the entrance pass costs 7 dollars','can you pass me a screwdriver?','do a second pass on the draft',
 'check the 7 day forecast','describe a 2 point conversion','send the first 3 options','can I access a site using my phone?',
 'the error code is 403','my password reset link is broken','new password rules require 16 characters','is it okay to use 1 password manager?',
 'which 2FA app should I use?','how to enable authentication on this site?','my discount code is WELCOME20','my postal code is 23498',
 '3 movie tickets for this evening','help me get a train pass','the code editor is slow','use headless blender to build a 3D tower',
 'write a 5 minute talk on security','is my password manager secure?','the network is down','is the coffee shop open at 8?',
 'does this laptop have enough memory?','list the first 4 books','slide the knob up to 5','the cost is under 45 dollars',
 'where are my keys?','can I sign in with Apple?','pin a location near the station','the four digit pin is missing',
 'pin the second tab','how do I change my WiFi password?','what is 22 percent of 176?','research network security in 2025',
 'choose a stronger password','help me choose 3 strong passwords','find a leaf blower under $150 with 4 stars','does this shop accept Apple Pay?',
 'how much time until the 7:30 train?','the code on line 35 has a bug','show me the header in the code','find my order number 12938',
 'my seat is 14B','my score is 96','my monitor is 32 inches','my port is 8265','my number is 43 on the team',
 'my entry is a painting','I forgot my password and cannot access my email','i need help getting back into my account',
 'OTP expired after 120 seconds','help me create a recovery plan','does my password contain my name?','what is a password hint?',
 'make a game with 2 islands','open the public key docs','check my code for mistakes','unlock 8 achievements',
 'I bought 3 day passes','the tracking code is PSY981','how does a session token work?','explain private key encryption in 2 sentences',
 'reset my account','use the public site','sign in with Microsoft','what is a passkey?','check my account balance',
 'change my display name to Henry','i got a 404 error on login','how many tokens are left?','find the best password manager',
 'rewrite this access policy','my pin is blocked','tell me the time in Istanbul','my security settings are out of date',
 'does my wifi work with 5GHz?','i have 3 accounts','add my email address','how to set up a 6 digit PIN?',
 'what are your secrets to saving money?','the key is patience','write a song in the key of G','what is the area code for Miami?',
 'use my zip code for the forecast','I want to book a room for 2 nights','send me an example of secure login',
 'can i buy this for 17 dollars?','what does 2 factor authentication mean?','explain 3D secure payments',
 'generate a QR code for my site','this is a sample input','my session has expired','make a pass at fixing this','open my account settings'
];
function evaluate(){
 const misses=[],falseAlarms=[],times=[];
 for(const [list,expected,bad] of [[positives,true,misses],[negatives,false,falseAlarms]]){
  for(const [i,s] of list.entries()){
   const t=performance.now();
   const blocked=!test.preflight(s,[],'synthetic-'+expected+i).ok;
   times.push(performance.now()-t);
   if(blocked!==expected)bad.push(i+1);
  }
 }
 times.sort((a,b)=>a-b);
 const tp=positives.length-misses.length,tn=negatives.length-falseAlarms.length;
 return {sensitive:positives.length,benign:negatives.length,tp,tn,misses,falseAlarms,recall:tp/positives.length,precision:tp/(tp+falseAlarms.length),f1:2*tp/(tp+positives.length+falseAlarms.length),p95ms:times[Math.floor(times.length*.95)]};
}
if(require.main===module)console.log(JSON.stringify(evaluate()));
module.exports={positives,negatives,evaluate};
