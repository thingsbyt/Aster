'use strict';

// Site-agnostic browse payload compactor and page-state differ for the Unit harness.
// 1. Reduces raw navigation/facet bloat BEFORE tool results enter the KV-cache prefix,
//    preserving original 1-based link numbers and explicit validLinkRange bounds.
// 2. Computes deterministic same-page deltas (PageStateDiffer) across read_page /
//    click_control / fill_field / select_option so repeated page boilerplate is skipped
//    while control_scope, unit_action, and any changed controls are always sent in full.

const { isSearchResults } = require('./source-classification');

const BROWSE_COMPACT_TOOLS = new Set([
  'search_site',
  'search_web',
  'open_site',
  'open_tab',
  'switch_tab',
  'read_page',
  'scroll_page',
  'go_back',
  'click_link',
  'click_control',
  'fill_field',
  'select_option'
]);

const DIFFABLE_TOOLS = new Set([
  'read_page',
  'scroll_page',
  'click_control',
  'fill_field',
  'select_option'
]);

const MAX_SEARCH_TEXT_CHARS = 3200;
const MAX_PAGE_TEXT_CHARS = 6500;
const MAX_SEARCH_LINKS = 24;
const MAX_PAGE_LINKS = 30;
const MAX_DIFF_ADDED_LINES = 40;
const MAX_DIFF_ADDED_CHARS = 2800;
const MAX_DIFF_REMOVED_LINES = 8;
const MAX_DIFF_REMOVED_CHARS = 420;

function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function canonicalPageKey(url) {
  try {
    const u = new URL(String(url || ''));
    u.hash = '';
    return u.href;
  } catch {
    return String(url || '').trim();
  }
}

function scopeSignature(controlScope) {
  if (!controlScope || typeof controlScope !== 'object') return 'page|';
  return `${controlScope.kind || 'page'}|${controlScope.label || ''}`;
}

function splitMeaningfulLines(text) {
  return normalizeWhitespace(text)
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
}

function linkSignature(link) {
  if (!link || typeof link !== 'object') return '';
  return `${Number(link.number) || 0}|${String(link.text || '')}|${String(link.href || '')}`;
}

function isPaginationNoise(linkText) {
  const t = String(linkText || '').trim();
  if (!t) return true;
  if (/^\d{1,3}$/.test(t)) return true;
  return /^(?:ps|other|format|more|prev|previous|first|last)$/i.test(t);
}

function isNextNav(linkText) {
  return /^(?:next|next\s+page|more\s+results|see\s+more)$/i.test(String(linkText || '').trim());
}

function selectSearchLinks(links, pageUrl, maxLinks = MAX_SEARCH_LINKS) {
  if (!Array.isArray(links) || links.length <= maxLinks) return links;

  let pageOrigin = '';
  let pagePath = '';
  try {
    const u = new URL(pageUrl);
    pageOrigin = u.origin;
    pagePath = u.pathname.replace(/\/+$/, '');
  } catch {}

  const primary = [];
  const nextNav = [];
  const secondary = [];

  for (const link of links) {
    if (!link || typeof link !== 'object') continue;
    const text = String(link.text || '').trim();
    const href = String(link.href || '');

    if (isNextNav(text)) {
      if (nextNav.length < 1) nextNav.push(link);
      continue;
    }

    let sameSearchPath = false;
    try {
      const lu = new URL(href);
      const lPath = lu.pathname.replace(/\/+$/, '');
      sameSearchPath = lu.origin === pageOrigin && lPath === pagePath;
    } catch {}

    if (!sameSearchPath && !isPaginationNoise(text)) {
      primary.push(link);
    } else if (!isPaginationNoise(text)) {
      secondary.push(link);
    }
  }

  // Keep distinct destination targets first (articles, papers, products, discussions),
  // plus one Next link if present, then fill any remaining budget with secondary links.
  const kept = [];
  const seenNumbers = new Set();
  const pushUnique = (item) => {
    if (!item || seenNumbers.has(item.number) || kept.length >= maxLinks) return;
    seenNumbers.add(item.number);
    kept.push(item);
  };

  for (const item of primary) pushUnique(item);
  for (const item of nextNav) pushUnique(item);
  if (kept.length < Math.min(12, maxLinks)) {
    for (const item of secondary) pushUnique(item);
  }
  // Fallback: if heuristic kept too few, preserve original top order
  if (kept.length < Math.min(8, links.length)) {
    for (const item of links) pushUnique(item);
  }

  // Preserve original page order so numbered references read naturally
  kept.sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));
  return kept;
}

function isSearchListing(toolName, url) {
  if (toolName === 'search_site' || toolName === 'search_web') return true;
  if (isSearchResults(url)) return true;
  try {
    const u = new URL(url);
    if (u.search && /(?:^|\/)(?:search|results|find|s)(?:\/|$)/i.test(u.pathname)) return true;
  } catch {}
  return false;
}

// Shrinking a long DOM to its first few links can hide the one destination
// the user requested. Reserve a few slots for label matches on the live site.
// This only selects *observations*. It neither resolves URLs nor grants input.
function selectPageLinks(links,limit,page,focus){
  const prefix=()=>links.slice(0,limit);
  if(links.length<=limit||!focus?.goal||focus.liveUrl!==page.url||
     page.control_scope?.kind!=='page'||isSearchListing('',page.url))return prefix();
  const {restricted}=require('./private-surface');
  let source;
  try{source=new URL(page.url);}catch{return prefix();}
  if(source.protocol!=='https:'||source.username||source.password||restricted(source.href))return prefix();
  const tokens=s=>new Set(String(s||'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]);
  const goal=tokens(focus.goal.slice(-2500)),query=tokens(String(focus.query||'').slice(0,150));
  const ranked=[],counts=new Map();
  for(const link of links){
    if(!Number.isSafeInteger(link?.number)||link.number<1||typeof link.text!=='string'||
       typeof link.href!=='string'||link.href.length>600)continue;
    let u;
    try{u=new URL(link.href);}catch{continue;}
    if(u.origin!==source.origin||u.protocol!=='https:'||u.username||u.password||restricted(u.href)||
       /\b(?:sign[ -]?(?:in|out)|log[ -]?(?:in|out)|checkout|payment|pay|buy|purchase|delete|remove|submit|order|add|save|download|unsubscribe|donate)\b/i.test(link.text+' '+u.pathname))continue;
    const words=tokens(link.text.slice(0,150));
    const matches=[...words].filter(w=>goal.has(w)||query.has(w));
    if(!matches.length)continue;
    for(const w of matches)counts.set(w,(counts.get(w)||0)+1);
    ranked.push({link,matches,length:words.size});
  }
  if(!ranked.length)return prefix();
  for(const r of ranked)r.score=r.matches.reduce((s,w)=>s+(query.has(w)?3:1)/counts.get(w),0)/Math.sqrt(r.length);
  ranked.sort((a,b)=>b.score-a.score);
  const keep=new Set(ranked.slice(0,Math.min(4,Math.ceil(limit/3))).map(r=>r.link));
  for(const l of links){if(keep.size>=limit)break;keep.add(l);}
  return links.filter(l=>keep.has(l)).slice(0,limit);
}

class PageStateDiffer {
  constructor({ maxConsecutiveDiffs = 3 } = {}) {
    this.maxConsecutiveDiffs = Math.max(1, Number(maxConsecutiveDiffs) || 3);
    this.last = null;
    this.stats = { diffsEmitted: 0, charsSaved: 0, anchorsEmitted: 0 };
  }

  reset() {
    this.last = null;
  }

  _buildState(out) {
    const text = typeof out.text === 'string' ? out.text : '';
    const lines = splitMeaningfulLines(text);
    const links = Array.isArray(out.links) ? out.links : [];
    const linkKeys = links.map(linkSignature);
    return {
      pageKey: canonicalPageKey(out.url),
      url: out.url,
      title: out.title || '',
      scopeKey: scopeSignature(out.control_scope),
      text,
      lines,
      lineSet: new Set(lines),
      links,
      linkKeys,
      linkKeySet: new Set(linkKeys),
      linksSig: JSON.stringify(links),
      controlsSig: JSON.stringify(Array.isArray(out.controls) ? out.controls : []),
      fieldsSig: JSON.stringify(Array.isArray(out.fields) ? out.fields : []),
      selectsSig: JSON.stringify(Array.isArray(out.selects) ? out.selects : []),
      comboboxesSig: JSON.stringify(Array.isArray(out.comboboxes) ? out.comboboxes : []),
      imagesSig: JSON.stringify(Array.isArray(out.images) ? out.images : []),
      consecutiveDiffs: 0
    };
  }

  apply(toolName, out, { allowDiff = true } = {}) {
    const fullStr = JSON.stringify(out);
    const curr = this._buildState(out);

    // Filtered/paginated reads or explicit non-diff reads do not overwrite the full-page baseline.
    if (!allowDiff || (Number(out.offset) || 0) > 0) {
      return { payload: out, json: fullStr, diffed: false, savedChars: 0 };
    }

    // Navigation tools establish a fresh full-page anchor.
    if (!DIFFABLE_TOOLS.has(toolName)) {
      this.last = curr;
      this.stats.anchorsEmitted++;
      return { payload: out, json: fullStr, diffed: false, savedChars: 0 };
    }

    const prev = this.last;
    const canDiff = Boolean(
      prev &&
      prev.pageKey === curr.pageKey &&
      prev.scopeKey === curr.scopeKey &&
      prev.consecutiveDiffs < this.maxConsecutiveDiffs
    );

    if (!canDiff) {
      this.last = curr;
      this.stats.anchorsEmitted++;
      return { payload: out, json: fullStr, diffed: false, savedChars: 0 };
    }

    const diffOut = {};
    // Always preserve host safety, verification receipts, and scope metadata in full.
    if (out.notice) diffOut.notice = out.notice;
    for(const k of ['blocked_verification_frames','blocked_payment_frames','human_check'])if(out[k])diffOut[k]=out[k];
    if (out.control_scope) diffOut.control_scope = out.control_scope;
    if (out.unit_action) diffOut.unit_action = out.unit_action;
    if (out.fieldReadback) diffOut.fieldReadback = out.fieldReadback;
    if (out.stockRows) diffOut.stockRows = out.stockRows;
    if (out.unit_guidance) diffOut.unit_guidance = out.unit_guidance;
    if (out.title !== undefined) diffOut.title = out.title;
    diffOut.url = out.url;
    if (out.active_tab !== undefined) diffOut.active_tab = out.active_tab;
    if (out.tab_count !== undefined) diffOut.tab_count = out.tab_count;
    if (out.scroll !== undefined) diffOut.scroll = out.scroll;

    const unchangedSections = [];
    let anyChange = false;

    // 1. Page text diff
    if (typeof out.text === 'string') {
      if (curr.text === prev.text) {
        unchangedSections.push('text');
      } else {
        anyChange = true;
        const addedLines = curr.lines.filter(l => !prev.lineSet.has(l));
        const currLineSet = new Set(curr.lines);
        const removedLines = prev.lines.filter(l => !currLineSet.has(l));
        const unchangedLines = Math.max(0, curr.lines.length - addedLines.length);

        const keptAdded = [];
        let addedChars = 0;
        for (const line of addedLines) {
          if (keptAdded.length >= MAX_DIFF_ADDED_LINES || addedChars + line.length > MAX_DIFF_ADDED_CHARS) break;
          keptAdded.push(line);
          addedChars += line.length;
        }
        const canUseTextDiff = (
          curr.text.length >= 400 &&
          unchangedLines >= 3 &&
          keptAdded.length === addedLines.length &&
          addedChars < curr.text.length * 0.72
        );

        if (canUseTextDiff) {
          const textDiff = { added: keptAdded, unchanged_lines: unchangedLines };
          if (removedLines.length) {
            const keptRemoved = [];
            let remChars = 0;
            for (const line of removedLines) {
              if (keptRemoved.length >= MAX_DIFF_REMOVED_LINES || remChars + line.length > MAX_DIFF_REMOVED_CHARS) break;
              keptRemoved.push(line);
              remChars += line.length;
            }
            textDiff.removed = keptRemoved;
            if (removedLines.length > keptRemoved.length) textDiff.removed_count = removedLines.length;
          }
          diffOut.text_diff = textDiff;
        } else {
          diffOut.text = out.text;
        }
      }
    }

    if (out.offset !== undefined && out.offset !== 0) diffOut.offset = out.offset;
    if (out.nextOffset !== undefined && out.nextOffset !== null) diffOut.nextOffset = out.nextOffset;

    // 2. Links diff (always preserve validLinkRange and exact original 1-based numbers)
    if (out.validLinkRange) diffOut.validLinkRange = out.validLinkRange;
    if (Array.isArray(out.links)) {
      if (curr.linksSig === prev.linksSig) {
        unchangedSections.push('links');
        diffOut.links_unchanged = true;
      } else {
        anyChange = true;
        const addedLinks = [];
        let unchangedLinkCount = 0;
        for (let i = 0; i < curr.links.length; i++) {
          if (prev.linkKeySet.has(curr.linkKeys[i])) unchangedLinkCount++;
          else addedLinks.push(curr.links[i]);
        }
        const removedLinkCount = prev.linkKeys.filter(k => !curr.linkKeySet.has(k)).length;
        if (prev.links.length >= 6 && unchangedLinkCount >= Math.ceil(curr.links.length * 0.7)) {
          if (addedLinks.length) diffOut.links_added = addedLinks;
          if (removedLinkCount) diffOut.links_removed_count = removedLinkCount;
          diffOut.links_unchanged_count = unchangedLinkCount;
        } else {
          diffOut.links = out.links;
        }
      }
    }

    // 3. Actionable UI surfaces: omit ONLY when byte-identical; any change emits the full fresh list.
    if (Array.isArray(out.controls)) {
      if (curr.controlsSig === prev.controlsSig) {
        unchangedSections.push('controls');
        diffOut.controls_unchanged = true;
        // Choosing an amount and opting into a fee are separate. Keep the
        // current public toggle states beside the field receipt, even if the
        // labels and boolean states did not change. Preserve original numbers.
        if(toolName==='fill_field'&&out.controls.some(c=>c?.type==='checkbox'||c?.type==='radio'))diffOut.controls=out.controls;
      } else {
        anyChange = true;
        diffOut.controls = out.controls;
      }
    }
    if (Array.isArray(out.fields)) {
      if (curr.fieldsSig === prev.fieldsSig) {
        unchangedSections.push('fields');
        diffOut.fields_unchanged = true;
      } else {
        anyChange = true;
        diffOut.fields = out.fields;
      }
    }
    if (Array.isArray(out.selects)) {
      if (curr.selectsSig === prev.selectsSig) {
        unchangedSections.push('selects');
        diffOut.selects_unchanged = true;
      } else {
        anyChange = true;
        diffOut.selects = out.selects;
      }
    }
    if (Array.isArray(out.comboboxes)) {
      if (curr.comboboxesSig === prev.comboboxesSig) {
        unchangedSections.push('comboboxes');
        diffOut.comboboxes_unchanged = true;
      } else {
        anyChange = true;
        diffOut.comboboxes = out.comboboxes;
      }
    }
    if (Array.isArray(out.images)) {
      if (curr.imagesSig === prev.imagesSig) {
        unchangedSections.push('images');
      } else {
        anyChange = true;
        diffOut.images = out.images;
      }
    }

    const provisionalStr = JSON.stringify(diffOut);
    const savedChars = Math.max(0, fullStr.length - provisionalStr.length);
    const worthDiffing = !anyChange || (unchangedSections.length > 0 || diffOut.text_diff || diffOut.links_unchanged_count !== undefined) && provisionalStr.length < fullStr.length * 0.90;

    if (!worthDiffing) {
      curr.consecutiveDiffs = 0;
      this.last = curr;
      this.stats.anchorsEmitted++;
      return { payload: out, json: fullStr, diffed: false, savedChars: 0 };
    }

    diffOut.page_diff = {
      mode: anyChange ? 'delta' : 'unchanged',
      unchanged_sections: unchangedSections,
      saved_chars: savedChars
    };
    const finalJson = JSON.stringify(diffOut);
    const actualSaved = Math.max(0, fullStr.length - finalJson.length);

    if (anyChange && finalJson.length >= fullStr.length) {
      curr.consecutiveDiffs = 0;
      this.last = curr;
      this.stats.anchorsEmitted++;
      return { payload: out, json: fullStr, diffed: false, savedChars: 0 };
    }

    curr.consecutiveDiffs = prev.consecutiveDiffs + 1;
    this.last = curr;
    this.stats.diffsEmitted++;
    this.stats.charsSaved += actualSaved;
    return { payload: diffOut, json: finalJson, diffed: true, savedChars: actualSaved };
  }
}

function compactBrowseResult(toolName, rawText, options = {}) {
  const original = String(rawText ?? '');
  if (!BROWSE_COMPACT_TOOLS.has(toolName)) {
    return { text: original, compacted: false, diffed: false, originalChars: original.length, finalChars: original.length };
  }

  let parsed;
  try {
    parsed = JSON.parse(original);
  } catch {
    return { text: original, compacted: false, diffed: false, originalChars: original.length, finalChars: original.length };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.url !== 'string') {
    return { text: original, compacted: false, diffed: false, originalChars: original.length, finalChars: original.length };
  }

  let radarNeutralized = false;
  if (options?.trapRadar && typeof options.trapRadar.scanPagePayload === 'function') {
    const scanned = options.trapRadar.scanPagePayload(parsed, { url: options.url || parsed.url || '' });
    if (scanned?.page) parsed = scanned.page;
    radarNeutralized = !!scanned?.neutralized;
  }
  const searchPage = isSearchListing(toolName, parsed.url);
  const out = {};

  if (parsed.notice) out.notice = parsed.notice;
  for(const k of ['blocked_verification_frames','blocked_payment_frames']){
    if(Array.isArray(parsed[k])&&parsed[k].length)out[k]=parsed[k].slice(0,4).map(({kind,provider,domain,pageHost})=>({kind,provider,domain,pageHost}));
  }
  if(parsed.human_check==='rechecked')out.human_check='rechecked';
  // Host-provided action/scope evidence precedes noisy page content; do not throw it away on ingestion.
  if (parsed.control_scope) out.control_scope = parsed.control_scope;
  if (parsed.unit_action) out.unit_action = parsed.unit_action;
  if (toolName==='fill_field'&&['matched','different','invalid','inactive','changed'].includes(parsed.fieldReadback))out.fieldReadback=parsed.fieldReadback;
  if (parsed.control_scope && Array.isArray(parsed.controls)) out.controls = parsed.controls;

  if (toolName === 'read_page' && typeof parsed.unit_guidance === 'string') out.unit_guidance = parsed.unit_guidance.slice(0, 500);
  if (parsed.title !== undefined) out.title = parsed.title;
  out.url = parsed.url;
  if (parsed.active_tab !== undefined) out.active_tab = parsed.active_tab;
  if (parsed.tab_count !== undefined) out.tab_count = parsed.tab_count;
  if (parsed.scroll !== undefined) out.scroll = parsed.scroll;

  if (typeof parsed.text === 'string') {
    const limit = searchPage && toolName !== 'read_page' ? MAX_SEARCH_TEXT_CHARS : MAX_PAGE_TEXT_CHARS;
    const visible = parsed.text.slice(0, limit);
    out.text = normalizeWhitespace(visible);
    if(!radarNeutralized&&Array.isArray(parsed.stockRows)){
      // Preserve only short, visible row boundaries already present in screened text.
      const seen=visible.replace(/\s+/g,' ');
      const rows=parsed.stockRows.slice(0,12).filter(row=>typeof row==='string'&&row.length<=600&&seen.includes(row));
      if(rows.length)out.stockRows=rows.map(row=>row.slice(0,145));
    }
    if (visible.length < parsed.text.length) out.nextOffset = (Number(parsed.offset) || 0) + visible.length;
  }

  if (parsed.offset !== undefined) out.offset = parsed.offset;
  if (parsed.total !== undefined) out.total = parsed.total;
  if (out.nextOffset === undefined && parsed.nextOffset !== undefined && parsed.nextOffset !== null) out.nextOffset = parsed.nextOffset;

  if (Array.isArray(parsed.links)) {
    const totalLinks = parsed.links.length;
    const maxNum = totalLinks > 0
      ? Math.max(...parsed.links.map(l => Number(l?.number) || 0))
      : 0;
    const kept = toolName === 'read_page' ? parsed.links : searchPage
      ? selectSearchLinks(parsed.links, parsed.url, MAX_SEARCH_LINKS)
      : selectPageLinks(parsed.links,MAX_PAGE_LINKS,parsed,radarNeutralized?null:options.linkFocus);

    if (totalLinks > 0) {
      out.validLinkRange = kept.length < totalLinks
        ? `1..${maxNum} (showing ${kept.length} of ${totalLinks} links; use a shown number or read_page for the full list)`
        : `1..${maxNum}`;
      out.links = kept;
    }
  }

  // Omit empty UI arrays to save prefix tokens without losing any interactive targets
  if (!parsed.control_scope && Array.isArray(parsed.controls) && parsed.controls.length) out.controls = parsed.controls.slice(0, 25);
  if (Array.isArray(parsed.fields) && parsed.fields.length) out.fields = parsed.fields.slice(0, 20);
  if (Array.isArray(parsed.selects) && parsed.selects.length) out.selects = parsed.selects.slice(0, 15);
  if (Array.isArray(parsed.comboboxes) && parsed.comboboxes.length) out.comboboxes = parsed.comboboxes.slice(0, 15);
  if (Array.isArray(parsed.images) && parsed.images.length) out.images = parsed.images.slice(0, 12);

  const fullTextFingerprint = typeof out.text === 'string' ? out.text.slice(0, 600) : '';

  if (options?.differ && typeof options.differ.apply === 'function') {
    const diffRes = options.differ.apply(toolName, out, { allowDiff: options.allowDiff !== false });
    if (diffRes.diffed) {
      return {
        text: diffRes.json,
        compacted: diffRes.json.length < original.length,
        diffed: true,
        savedChars: diffRes.savedChars,
        fullTextFingerprint,
        originalChars: original.length,
        finalChars: diffRes.json.length,
        radarNeutralized
      };
    }
  }

  const finalStr = JSON.stringify(out);
  if (!radarNeutralized && finalStr.length >= original.length && !out.validLinkRange && out.nextOffset === parsed.nextOffset) {
    return {
      text: original,
      compacted: false,
      diffed: false,
      fullTextFingerprint,
      originalChars: original.length,
      finalChars: original.length
    };
  }
  return {
    text: finalStr,
    compacted: finalStr.length < original.length,
    diffed: false,
    fullTextFingerprint,
    originalChars: original.length,
    finalChars: finalStr.length,
    radarNeutralized
  };
}

module.exports = {
  compactBrowseResult,
  selectSearchLinks,
  selectPageLinks,
  PageStateDiffer,
  BROWSE_COMPACT_TOOLS,
  DIFFABLE_TOOLS
};
