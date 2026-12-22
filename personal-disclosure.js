'use strict';

// This check is deliberately narrow. Passwords and vault entries have their own
// checks. Conversation about the user is ordinary input, including contact info.
function normalize(s){
 return /[^\x00-\x7f]/.test(s)?s.normalize('NFKC')
  .replace(/[\p{Cf}\u034f\ufe00-\ufe0f]/gu,'')
  .replace(/[\u2010-\u2015\u2212]/g,'-'):s;
}
const ssnName=/^(?:ssn|socialsecurity(?:number|no)?)$/;
const cardName=/^(?:(?:credit|debit|payment)?card(?:number|no)?|ccnumber)$/;
const ssnValue=/^\d{3}[ -]?\d{2}[ -]?\d{4}(?!\w|[ -]\d|\.\d)/;
const cardValue=/^\d(?:[ -]?\d){12,18}(?!\w|[ -]\d|\.\d)/;
const labels=/\b(ssn|social[ _-]?security(?:[ _-]?(?:number|no))?|(?:(?:credit|debit|payment)[ _-]?)?card(?:[ _-]?(?:number|no))?|cc[ _-]?number)\b["']?\.?\s*(?:is\b\s*)?(?:[:=#]\s*)?["']?/gi;
// An unlabelled nine-digit number alone could be any identifier.
const ssnShape=/(?<![\w.-])(?<!\d )\d{3}([ -])\d{2}\1\d{4}(?!\w|[ -]\d|\.\d)/;
const panCandidate=/(?<![\w.+-])(?<!\d )\d(?:[ -]?\d){12,18}(?!\w|[ -]\d|\.\d)/g;
// A copied expiry can be swallowed as an extra group of card digits.
// Recognize the date boundary without accepting arbitrary long numbers.
const withExpiry=/(?<![\w.+-])(?<!\d )(\d(?:[ -]?\d){12,18})(?:[ \t]+\d{3,4})?[ \t]+(?:0?[1-9]|1[0-2])\/(?:20)?\d\d\b/g;

// A timestamp, phone or labelled identifier can pass Luhn by chance.
// Only disambiguate an immediate label, after checking payment labels.
const otherNumericField=/\b(?:timestamp|epoch|id|uid|phone|telephone|(?:order|user|tracking)[ _-]?id)["']?\s*(?:(?:[:=#]|\bis\b)\s*)?["']?$/i;
function luhn(candidate){
 const digits=candidate.replace(/[ -]/g,'');
 if(/^(\d)\1+$/.test(digits))return false;
 let sum=0,double=false;
 for(let i=digits.length-1;i>=0;i--,double=!double){
  let n=digits.charCodeAt(i)-48;
  if(double&&(n*=2)>9)n-=9;
  sum+=n;
 }
 return sum%10===0;
}
function fieldName(key){return key.toLowerCase().replace(/[\s_-]+/g,'');}

// An explicitly labelled number can still be private when mistyped.
function privateField(key,value){
 if(typeof key!=='string'||key.length>80||typeof value!=='string'&&typeof value!=='number')return false;
 const label=fieldName(normalize(key));
 const pattern=ssnName.test(label)?ssnValue:cardName.test(label)?cardValue:null;
 return pattern!==null&&pattern.test(normalize(String(value).trimStart().slice(0,96)));
}
function detectDisclosureKind(text){
 if(typeof text!=='string'||!text)return null;
 const s=normalize(text);
 if(ssnShape.test(s))return 'ssn';
 for(const m of s.matchAll(labels)){
  const start=m.index+m[0].length,tail=s.slice(start,start+96);
  if(ssnName.test(fieldName(m[1]))){
   if(ssnValue.test(tail))return 'ssn';
  }else if(cardValue.test(tail))return 'card';
 }
 for(const m of s.matchAll(panCandidate)){
  if(!luhn(m[0]))continue;
  if(!otherNumericField.test(s.slice(Math.max(0,m.index-64),m.index)))return 'card';
 }
 if(s.includes('/'))for(const m of s.matchAll(withExpiry)){
  if(otherNumericField.test(s.slice(Math.max(0,m.index-64),m.index)))continue;
  const candidate=m[1];
  if(luhn(candidate))return 'card';
  // A three- or four-digit security code may also precede the expiry.
  const shorter=candidate.replace(/ \d{3,4}$/,'');
  if(shorter!==candidate&&shorter.replace(/[ -]/g,'').length>=13&&luhn(shorter))return 'card';
 }
 return null;
}
function detectsDisclosure(text){return detectDisclosureKind(text)!==null;}
module.exports={detectDisclosureKind,detectsDisclosure,privateField};
