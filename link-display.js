// Only shorten the model-facing preview. The browser retains the original URL
// and applies navigation and domain checks to that original when clicked.
function displayLink(link,number){let href=link.href,shortened=false;if(href.length>240){try{const u=new URL(href);u.search='';u.hash='';href=u.href;shortened=true;}catch{href=href.slice(0,200);shortened=true;}}return {number,text:link.text,href,...(shortened?{notice:'URL preview shortened; opening uses the original link.'}:{})};}
function matchesExpectedLink(links,index,expected){const link=links[index];if(!link||typeof expected!=='string')return false;if(link.href===expected)return true;const preview=displayLink(link,index+1);return !!preview.notice&&preview.href===expected&&links.filter((item,i)=>displayLink(item,i+1).href===expected).length===1;}
module.exports={displayLink,matchesExpectedLink};
