'use strict';
// Offline copy of the exact solver and browser experiment used in Aster.
const fs=require('node:fs'),path=require('node:path');
const load=f=>fs.readFileSync(path.resolve(__dirname,'..',f),'utf8');
const html=`<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pip | From scrolling to counting</title>
<style>
body{background:radial-gradient(ellipse at 10% 0,#153136,transparent 58%),#09161c;margin:0;color:#f1f8fa;min-height:100vh}
main{margin:auto;width:min(816px,90vw);padding:clamp(30px,6vh,82px) 0}
${load('pip-native.css')}
</style></head><body><main id="test"></main>
<script>${load('pip-analogies.js')}</script>
<script>${load('pip-native.js')}</script>
<script>PipNative.mount(document.getElementById('test'));</script>
</body></html>`;
fs.writeFileSync(process.argv[2]||'Pip_Transfer_Lab.html',html);
