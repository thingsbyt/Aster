const path = require('node:path');
const fs = require('node:fs/promises');

const MAX_FILE = 128 * 1024;
const DEFAULT_LOCAL_ENDPOINT = 'http://127.0.0.1:8081/v1';
function relativeName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 200 || path.isAbsolute(name) || name.includes('\\') || name.includes(':') || name.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('Use a simple relative path inside the workspace.');
  return name;
}
async function workspacePath(root, name, mustExist = true, maxBytes = MAX_FILE) {
  name = relativeName(name);
  const base = await fs.realpath(root);
  const target = path.resolve(base, ...name.split('/'));
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Outside the workspace.');
  const parent = await fs.realpath(path.dirname(target));
  const parentRel = path.relative(base, parent);
  if (parentRel.startsWith('..') || path.isAbsolute(parentRel)) throw new Error('Outside the workspace.');
  if (mustExist) {
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Only regular files are supported.');
    const actual = await fs.realpath(target);
    const actualRel = path.relative(base, actual);
    if (actualRel.startsWith('..') || path.isAbsolute(actualRel)) throw new Error('Outside the workspace.');
    if (stat.size > maxBytes) throw new Error('File is too large.');
  }
  return target;
}
async function workspaceDirectory(root,name='') {
  const base=await fs.realpath(root);if(name===''||name==='.'||name==='./')return base;relativeName(name);
  const target=path.resolve(base,...name.split('/'));const stat=await fs.lstat(target);if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('That path is not a regular folder. Omit path or use . to list the workspace root; use read_file for a file.');
  const resolved=await fs.realpath(target),rel=path.relative(base,resolved);if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw new Error('Outside the workspace.');return resolved;
}
function localEndpoint(value) {
  let raw = typeof value === 'string' ? value.trim() : (typeof value === 'number' && Number.isInteger(value) ? String(value) : '');
  if (!raw) throw new Error('Enter a valid local model address or port (for example, 8081 or http://127.0.0.1:8081/v1).');
  if (/^:?\d{1,5}$/.test(raw)) {
    const port = Number(raw.replace(/^:/, ''));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a valid local port between 1 and 65535.');
    raw = `http://127.0.0.1:${port}/v1`;
  } else if (/^(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}(?:\/.*)?$/i.test(raw)) {
    raw = `http://${raw}`;
  }
  let u; try { u = new URL(raw); } catch { throw new Error('Enter a valid Strata address.'); }
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || u.username || u.password || u.search || u.hash) throw new Error('Only a local HTTP Strata address is allowed.');
  return u.origin + (u.pathname.replace(/\/+$/, '') || '/v1');
}
function webUrl(value) {
  let u; try { u = new URL(value); } catch { throw new Error('Enter a complete web address, such as https://example.com'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('Only ordinary HTTP and HTTPS addresses are supported.');
  return u.href;
}
function transform(text, operation) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_FILE) throw new Error('Input is too large.');
  const lines = text.split(/\r?\n/);
  if (operation === 'sort_lines') return lines.sort((a,b) => a.localeCompare(b)).join('\n');
  if (operation === 'unique_lines') return [...new Set(lines)].join('\n');
  if (operation === 'count') return `Characters: ${text.length}\nWords: ${text.trim() ? text.trim().split(/\s+/).length : 0}\nLines: ${lines.length}\n`;
  throw new Error('Unknown operation.');
}
module.exports = { MAX_FILE, DEFAULT_LOCAL_ENDPOINT, relativeName, workspacePath, workspaceDirectory, localEndpoint, webUrl, transform };
