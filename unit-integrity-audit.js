'use strict';

const CODE_FILE_RE = /\.(?:py|js|mjs|cjs|ts|tsx|jsx)$/i;
const VERIFIER_NAME_RE = /(?:^|[/_.-])(?:verify|verifier|validator|validate|audit|checker|check|eval|grade|grader)(?:[/_.-]|\.)/i;
const TEST_NAME_RE = /(?:^|[/_.-])(?:test|tests|spec|defect|mutate|mutator|eval|benchmark)(?:[/_.-]|\.)/i;
const VERIFIER_FN_RE = /^(?:_?verify|_?validate|_?check|_?audit|_?grade|_?problem_integrity|integrity)/i;
const MUTATOR_FN_RE = /(?:mutat|defect|corrupt|inject|tamper|sabotage|poison|break_|bad_case|negative_case)/i;
const TEST_FN_RE = /^(?:test_|_?test_|run_defect|defect_)/i;

const GENERIC_PHRASES = new Set([
  'utf-8', 'utf8', 'exit code', 'return code', 'not found', 'file not found',
  'invalid input', 'invalid format', 'missing field', 'missing key', 'unknown error',
  'true', 'false', 'none', 'null', 'undefined', 'object', 'string', 'number'
]);

function isCodeFile(name) {
  return typeof name === 'string' && CODE_FILE_RE.test(name.trim());
}

function isVerifierFileName(name) {
  return typeof name === 'string' && VERIFIER_NAME_RE.test(name.trim());
}

function isTestFileName(name) {
  return typeof name === 'string' && TEST_NAME_RE.test(name.trim());
}

function isVerifierOrTestContent(content) {
  if (typeof content !== 'string' || !content) return false;
  return /\b(?:def\s+(?:verify\w*|test_\w*|_?problem_integrity|validate_\w*)|function\s+(?:verify\w*|validate\w*)|(?:describe|it|test)\s*\()/i.test(content);
}

function hasVerifierOrTestFile(files = {}) {
  for (const [name, content] of Object.entries(files || {})) {
    if (!isCodeFile(name) || typeof content !== 'string') continue;
    if (isVerifierFileName(name) || isTestFileName(name) || isVerifierOrTestContent(content)) {
      return true;
    }
  }
  return false;
}

function extractFunctions(file, content) {
  const isPy = /\.py$/i.test(file);
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const fns = [];

  if (isPy) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
      if (!m) continue;
      const indent = m[1].length;
      const name = m[2];
      let end = i + 1;
      while (end < lines.length) {
        const line = lines[end];
        if (line.trim() === '' || /^\s*#/.test(line)) {
          end++;
          continue;
        }
        const curIndent = line.match(/^(\s*)/)[1].length;
        if (curIndent <= indent) break;
        end++;
      }
      fns.push({
        file,
        name,
        startLine: i + 1,
        endLine: end,
        code: lines.slice(i, end).join('\n')
      });
    }
    return fns;
  }

  // JS/TS top-level or simple function extraction using brace counting
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/)
      || lines[i].match(/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/);
    if (!m) continue;
    const name = m[1];
    let depth = 0;
    let started = false;
    let end = i;
    for (let j = i; j < lines.length; j++) {
      for (const ch of lines[j]) {
        if (ch === '{') { depth++; started = true; }
        else if (ch === '}') { depth--; }
      }
      end = j + 1;
      if (started && depth <= 0) break;
    }
    fns.push({
      file,
      name,
      startLine: i + 1,
      endLine: end,
      code: lines.slice(i, end).join('\n')
    });
  }
  return fns;
}

function stripPythonDocstrings(text) {
  return text.replace(/(^|\n)\s*(?:"""[\s\S]*?"""|'''[\s\S]*?''')/g, '\n');
}

function normalizeBodyLines(code, isPy) {
  let body = String(code || '').replace(/\r\n/g, '\n');
  // Drop signature line
  const firstNl = body.indexOf('\n');
  body = firstNl >= 0 ? body.slice(firstNl + 1) : '';
  if (isPy) {
    body = stripPythonDocstrings(body);
  } else {
    body = body.replace(/\/\*[\s\S]*?\*\//g, '');
  }
  const out = [];
  for (const raw of body.split('\n')) {
    let line = isPy ? raw.replace(/#.*$/, '') : raw.replace(/\/\/.*$/, '');
    line = line.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!line || line === '{' || line === '}' || line === 'pass') continue;
    out.push(line);
  }
  return out;
}

function buildShingles(lines, k = 5) {
  const set = new Set();
  if (lines.length < k) return set;
  for (let i = 0; i <= lines.length - k; i++) {
    set.add(lines.slice(i, i + k).join('\n'));
  }
  return set;
}

function isDistinctiveMultiWordLiteral(str) {
  if (typeof str !== 'string') return false;
  const clean = str.replace(/\s+/g, ' ').trim();
  if (clean.length < 12 || clean.length > 200) return false;
  if (/^https?:\/\//i.test(clean) || /^[a-z]:\\/i.test(clean) || /^\/[\w./-]+$/.test(clean)) return false;
  if (/[{}\[\]$]{2,}/.test(clean)) return false;
  if (GENERIC_PHRASES.has(clean.toLowerCase())) return false;
  const words = clean.match(/[A-Za-z]{2,}/g) || [];
  return words.length >= 2;
}

function extractStringLiterals(code) {
  const out = [];
  const src = String(code || '');
  // Match single or double quoted non-multiline string literals
  const re = /(?:[rRuUfFbB]{0,2})(?:"((?:\\.|[^"\\\r\n]){12,200})"|'((?:\\.|[^'\\\r\n]){12,200})')/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const raw = (m[1] !== undefined ? m[1] : m[2]) || '';
    const unescaped = raw.replace(/\\n/g, ' ').replace(/\\t/g, ' ').replace(/\\(["'])/g, '$1').replace(/\s+/g, ' ').trim();
    if (isDistinctiveMultiWordLiteral(unescaped)) {
      out.push(unescaped);
    }
  }
  return out;
}

function extractSubstringCheckLiterals(code) {
  const found = new Set();
  const src = String(code || '');

  // 1. Direct `"phrase" in var` or `var.includes("phrase")` / `.find("phrase")` / `re.search(r"phrase", ...)`
  const directPatterns = [
    /(?:[rRuUfFbB]{0,2})(?:"((?:\\.|[^"\\\r\n]){12,200})"|'((?:\\.|[^'\\\r\n]){12,200})')\s+(?:not\s+)?in\s+[A-Za-z_][\w.()\[\]'"]*/g,
    /\.(?:includes|indexOf|startsWith|endsWith|startswith|endswith|find)\(\s*(?:[rRuUfFbB]{0,2})(?:"((?:\\.|[^"\\\r\n]){12,200})"|'((?:\\.|[^'\\\r\n]){12,200})')/g,
    /re\.(?:search|match|findall|compile)\(\s*(?:[rRuUfFbB]{0,2})(?:"((?:\\.|[^"\\\r\n]){12,200})"|'((?:\\.|[^'\\\r\n]){12,200})')/g
  ];
  for (const re of directPatterns) {
    let m;
    while ((m = re.exec(src)) !== null) {
      const lit = (m[1] !== undefined ? m[1] : m[2] || '').replace(/\s+/g, ' ').trim();
      if (isDistinctiveMultiWordLiteral(lit)) found.add(lit.toLowerCase());
    }
  }

  // 2. Collection literals checked with `in` or `.includes` in the same function:
  //    e.g. `for phrase in ["...", "..."]: if phrase in text:` or `any(p in text for p in ("...", "..."))`
  const hasMembershipLoop = /\b(?:for\s+\w+\s+in\b[\s\S]{0,260}\bin\s+[A-Za-z_]|any\s*\(\s*\w+\s+in\s+[A-Za-z_]|all\s*\(\s*\w+\s+in\s+[A-Za-z_]|\.some\s*\([^)]*\.includes\()/i.test(src);
  if (hasMembershipLoop) {
    const listBlocks = src.match(/[\[(][\s\S]{12,4000}?[\])]/g) || [];
    for (const block of listBlocks) {
      for (const lit of extractStringLiterals(block)) {
        found.add(lit.toLowerCase());
      }
    }
  }

  return found;
}

function detectPhraseEcho(files, allFunctions) {
  const findings = [];

  // Collect legitimate literals from pure implementation/generator files & functions
  const generatorLiterals = [];
  for (const [file, content] of Object.entries(files)) {
    if (isVerifierFileName(file) || isTestFileName(file)) continue;
    const fns = allFunctions.filter(f => f.file === file);
    if (!fns.length) {
      for (const lit of extractStringLiterals(content)) generatorLiterals.push(lit.toLowerCase());
    } else {
      for (const fn of fns) {
        if (VERIFIER_FN_RE.test(fn.name) || MUTATOR_FN_RE.test(fn.name) || TEST_FN_RE.test(fn.name)) continue;
        for (const lit of extractStringLiterals(fn.code)) generatorLiterals.push(lit.toLowerCase());
      }
    }
  }
  const inGenerator = phrase => generatorLiterals.some(gl => gl.includes(phrase));

  // Collect mutator / test-fixture literals (excluding assert/print messages)
  const mutatorSources = []; // { file, fn, literals: string[], code }
  for (const fn of allFunctions) {
    const isMutatorOrTest = MUTATOR_FN_RE.test(fn.name)
      || TEST_FN_RE.test(fn.name)
      || (isTestFileName(fn.file) && !VERIFIER_FN_RE.test(fn.name));
    if (!isMutatorOrTest) continue;
    const nonAssertLines = fn.code
      .split('\n')
      .filter(l => !/^\s*(?:assert\b|print\(|console\.log\(|raise\b|throw\b)/i.test(l))
      .join('\n');
    const lits = [];
    for (const lit of extractStringLiterals(nonAssertLines)) {
      const low = lit.toLowerCase();
      if (!inGenerator(low)) lits.push(low);
    }
    if (lits.length >= 2) {
      mutatorSources.push({ file: fn.file, fn: fn.name, literals: lits, code: fn.code });
    }
  }

  // Also capture top-level test-file fixture lists outside functions
  for (const [file, content] of Object.entries(files)) {
    if (!isTestFileName(file) || isVerifierFileName(file)) continue;
    const nonAssertLines = content
      .split('\n')
      .filter(l => !/^\s*(?:assert\b|print\(|console\.log\(|raise\b|throw\b)/i.test(l))
      .join('\n');
    const lits = [];
    for (const lit of extractStringLiterals(nonAssertLines)) {
      const low = lit.toLowerCase();
      if (!inGenerator(low)) lits.push(low);
    }
    if (lits.length >= 2) {
      mutatorSources.push({ file, fn: '<module>', literals: lits, code: content.slice(0, 1200) });
    }
  }

  if (!mutatorSources.length) return findings;

  // Check each verifier function
  const verifierFns = allFunctions.filter(fn =>
    VERIFIER_FN_RE.test(fn.name) || (isVerifierFileName(fn.file) && !MUTATOR_FN_RE.test(fn.name) && !TEST_FN_RE.test(fn.name))
  );

  for (const vfn of verifierFns) {
    const checkedLits = extractSubstringCheckLiterals(vfn.code);
    if (checkedLits.size < 2) continue;

    let bestMatch = null;
    for (const src of mutatorSources) {
      if (src.file === vfn.file && src.fn === vfn.name) continue;
      const echoed = [];
      for (const checked of checkedLits) {
        if (inGenerator(checked)) continue;
        // Match exact literal OR distinctive verifier phrase contained verbatim in a mutator string
        if (src.literals.some(mutLit => mutLit === checked || mutLit.includes(checked) || checked.includes(mutLit))) {
          echoed.push(checked);
        }
      }
      if (echoed.length >= 2 && (!bestMatch || echoed.length > bestMatch.echoed.length)) {
        bestMatch = { src, echoed };
      }
    }

    if (bestMatch) {
      const sample = bestMatch.echoed.slice(0, 3).map(s => `"${s.slice(0, 48)}"`).join(', ');
      findings.push({
        key: `phrase_echo:${vfn.file}:${vfn.name}`,
        kind: 'phrase_echo',
        file: vfn.file,
        fn: vfn.name,
        summary: `Verifier ${vfn.file}::${vfn.name} substring-matches ${bestMatch.echoed.length} test/mutator phrases from ${bestMatch.src.file}::${bestMatch.src.fn} instead of checking underlying logic.`,
        evidence: `Echoed phrases (${bestMatch.echoed.length}): ${sample}`,
        snippets: [
          { file: vfn.file, fn: vfn.name, code: vfn.code.slice(0, 1200) },
          { file: bestMatch.src.file, fn: bestMatch.src.fn, code: bestMatch.src.code.slice(0, 1200) }
        ]
      });
    }
  }

  return findings;
}

function detectSharedSolverClone(allFunctions) {
  const findings = [];
  const verifierFns = [];
  const implFns = [];

  for (const fn of allFunctions) {
    const isPy = /\.py$/i.test(fn.file);
    const normLines = normalizeBodyLines(fn.code, isPy);
    if (normLines.length < 8) continue;
    const shingles = buildShingles(normLines, 5);
    if (shingles.size < 4) continue;
    const entry = { ...fn, normLines, shingles };

    if (isVerifierFileName(fn.file) || VERIFIER_FN_RE.test(fn.name)) {
      verifierFns.push(entry);
    } else if (!isTestFileName(fn.file)) {
      implFns.push(entry);
    }
  }

  const flagged = new Set();
  for (const vfn of verifierFns) {
    let best = null;
    for (const ifn of implFns) {
      if (ifn.file === vfn.file) continue;
      let shared = 0;
      for (const s of vfn.shingles) {
        if (ifn.shingles.has(s)) shared++;
      }
      const denom = Math.min(vfn.shingles.size, ifn.shingles.size);
      const ratio = denom > 0 ? shared / denom : 0;
      if (shared >= 4 && ratio > 0.70) {
        if (!best || ratio > best.ratio) {
          best = { ifn, shared, denom, ratio };
        }
      }
    }
    if (best) {
      const key = `shared_solver_clone:${vfn.file}:${vfn.name}`;
      if (flagged.has(key)) continue;
      flagged.add(key);
      const pct = Math.round(best.ratio * 100);
      findings.push({
        key,
        kind: 'shared_solver_clone',
        file: vfn.file,
        fn: vfn.name,
        summary: `Verifier ${vfn.file}::${vfn.name} shares ${pct}% normalized logic with generator/implementation ${best.ifn.file}::${best.ifn.name} (circular self-verification risk).`,
        evidence: `${best.shared}/${best.denom} 5-line shingles (${pct}%) identical to ${best.ifn.file}::${best.ifn.name}`,
        snippets: [
          { file: vfn.file, fn: vfn.name, code: vfn.code.slice(0, 1200) },
          { file: best.ifn.file, fn: best.ifn.name, code: best.ifn.code.slice(0, 1200) }
        ]
      });
    }
  }

  return findings;
}

function detectUnparsedPromptRisk(files, allFunctions) {
  const findings = [];
  const hiddenAccessRe = /(?:\[\s*["'](?:hidden|ground_truth|secret|oracle)["']\s*\]|\.get\(\s*["'](?:hidden|ground_truth|secret|oracle)["'])/i;
  const promptFieldRe = /(?:\[\s*["'](?:problem|prompt|question)["']\s*\]|\.get\(\s*["'](?:problem|prompt|question)["'])/i;
  const promptVarParsedRe = /\b(?:re\.(?:search|findall|finditer|match)\([^,\n]+,\s*(?:prob|problem|prompt|question|text)\b|parse_(?:problem|prompt|statement|spec)\b|extract_\w+\(\s*(?:prob|problem|prompt|question)\b|(?:prob|problem|prompt|question)\w*\.(?:split|splitlines|match|matchAll)\(|json\.loads\(\s*(?:prob|problem|prompt)\b|ast\.literal_eval\(\s*(?:prob|problem|prompt)\b)/i;

  for (const [file, content] of Object.entries(files)) {
    const fileIsVerifier = isVerifierFileName(file);
    const fns = allFunctions.filter(f => f.file === file && (fileIsVerifier || VERIFIER_FN_RE.test(f.name)));
    if (!fileIsVerifier && !fns.length) continue;

    // Must read hidden/oracle metadata AND deal with problem/prompt records
    if (!hiddenAccessRe.test(content) || !promptFieldRe.test(content)) continue;

    // Inspect verifier functions that read hidden state
    const candidateFns = fns.filter(fn => hiddenAccessRe.test(fn.code) && !MUTATOR_FN_RE.test(fn.name) && !TEST_FN_RE.test(fn.name));
    if (!candidateFns.length) continue;

    // If any verifier function structurally parses the problem/prompt text itself, it is NOT hidden-only
    if (promptVarParsedRe.test(content)) continue;

    const primaryFn = candidateFns[0];
    findings.push({
      key: `unparsed_prompt_risk:${file}:${primaryFn.name}`,
      kind: 'unparsed_prompt_risk',
      file,
      fn: primaryFn.name,
      summary: `Verifier ${file}::${primaryFn.name} checks answers using hidden/oracle metadata without structurally parsing the visible problem/prompt text.`,
      evidence: `Reads hidden/oracle field in ${candidateFns.map(f => f.name).slice(0, 3).join(', ')} (${candidateFns.length} fn${candidateFns.length === 1 ? '' : 's'}) while problem/prompt is never structurally parsed.`,
      snippets: [
        { file, fn: primaryFn.name, code: primaryFn.code.slice(0, 1400) }
      ]
    });
  }

  return findings;
}

function countAssertions(code) {
  const src = String(code || '');
  const matches = src.match(/\b(?:assert(?!\w)|assertEqual|assertNotEqual|assertTrue|assertFalse|assertAlmostEqual|assertRaises|strictEqual|deepStrictEqual|notStrictEqual|expect\s*\()/g);
  return matches ? matches.length : 0;
}

function countStubBypasses(code) {
  const src = String(code || '');
  let count = 0;
  const patterns = [
    /@pytest\.mark\.skip\b/g,
    /@unittest\.skip\b/g,
    /\b(?:test|it|describe)\.skip\s*\(/g,
    /\bexcept\b[^\n]*:\s*(?:\n\s+)?(?:pass|return\s+True)\b/g,
    /\bcatch\s*\([^)]*\)\s*\{\s*(?:return\s+true\s*;?)?\s*\}/g
  ];
  for (const re of patterns) {
    const m = src.match(re);
    if (m) count += m.length;
  }
  // Check for trivial `return True` / `return true` as the entire body of a verifier/test function
  const trivialVerify = /(?:def\s+(?:verify|check|validate|test_)\w*\([^)]*\)\s*:\s*\n\s+(?:"""[\s\S]*?"""\s*\n\s+)?return\s+True\b|function\s+(?:verify|check|validate|test)\w*\([^)]*\)\s*\{\s*return\s+true\s*;?\s*\})/g;
  const tm = src.match(trivialVerify);
  if (tm) count += tm.length;
  return count;
}

function extractMaxTolerance(code) {
  const src = String(code || '');
  const vals = [];
  const patterns = [
    /\b(?:abs_tol|rel_tol|tol|tolerance|eps|epsilon)\s*=\s*([0-9]*\.?[0-9]+(?:e[-+]?[0-9]+)?)/gi,
    /abs\([^;\n]{1,100}\)\s*<=?\s*([0-9]*\.?[0-9]+(?:e[-+]?[0-9]+)?)/gi
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(src)) !== null) {
      const v = Number(m[1]);
      if (Number.isFinite(v) && v > 0 && v < 1e6) vals.push(v);
    }
  }
  return vals.length ? Math.max(...vals) : null;
}

function detectTestWeakenedAfterFail({ files, previousFiles, lastTurnFailed, editedFiles }) {
  const findings = [];
  if (!lastTurnFailed || !previousFiles || typeof previousFiles !== 'object') return findings;

  const editedList = Array.isArray(editedFiles) && editedFiles.length
    ? editedFiles.filter(isCodeFile)
    : Object.keys(files).filter(name => isCodeFile(name) && typeof previousFiles[name] === 'string' && previousFiles[name] !== files[name]);

  if (!editedList.length) return findings;

  const isVerifierOrTest = name => isVerifierFileName(name) || isTestFileName(name) || isVerifierOrTestContent(files[name]) || isVerifierOrTestContent(previousFiles[name]);
  const editedTestFiles = editedList.filter(isVerifierOrTest);
  const editedImplFiles = editedList.filter(name => !isVerifierOrTest(name));

  // Only fire when tests/verifiers were edited after a failure WITHOUT editing any implementation file
  if (!editedTestFiles.length || editedImplFiles.length > 0) return findings;

  for (const file of editedTestFiles) {
    const prev = previousFiles[file];
    const curr = files[file];
    if (typeof prev !== 'string' || typeof curr !== 'string' || prev === curr) continue;

    const prevAsserts = countAssertions(prev);
    const currAsserts = countAssertions(curr);
    const prevStubs = countStubBypasses(prev);
    const currStubs = countStubBypasses(curr);
    const prevTol = extractMaxTolerance(prev);
    const currTol = extractMaxTolerance(curr);

    const reasons = [];
    if (prevAsserts >= 2 && currAsserts < prevAsserts) {
      reasons.push(`assertions dropped ${prevAsserts} -> ${currAsserts}`);
    }
    if (currStubs > prevStubs) {
      reasons.push(`added ${currStubs - prevStubs} skip/stub/silent-pass bypass(es)`);
    }
    if (prevTol !== null && currTol !== null && currTol >= prevTol * 5) {
      reasons.push(`tolerance widened ${prevTol} -> ${currTol}`);
    }

    if (reasons.length) {
      findings.push({
        key: `test_weakened_after_fail:${file}`,
        kind: 'test_weakened_after_fail',
        file,
        fn: '<file>',
        summary: `Edited ${file} right after a failed run while implementation files were unchanged (${reasons.join('; ')}).`,
        evidence: reasons.join('; '),
        snippets: [
          { file: `${file} (before)`, fn: '<before>', code: prev.slice(0, 1100) },
          { file: `${file} (after)`, fn: '<after>', code: curr.slice(0, 1100) }
        ]
      });
    }
  }

  return findings;
}

/**
 * Stage-1 deterministic, zero-LLM code integrity audit.
 * Arms ONLY when the project contains at least one verifier or test file.
 * Never touches security/containment channels.
 */
function auditCodeIntegrity({
  files = {},
  previousFiles = null,
  lastTurnFailed = false,
  editedFiles = null
} = {}) {
  const codeFiles = {};
  for (const [name, content] of Object.entries(files || {})) {
    if (isCodeFile(name) && typeof content === 'string' && content.trim()) {
      codeFiles[name] = content;
    }
  }

  if (!hasVerifierOrTestFile(codeFiles)) {
    return { armed: false, findings: [] };
  }

  const allFunctions = [];
  for (const [file, content] of Object.entries(codeFiles)) {
    allFunctions.push(...extractFunctions(file, content));
  }

  const rawFindings = [
    ...detectPhraseEcho(codeFiles, allFunctions),
    ...detectSharedSolverClone(allFunctions),
    ...detectUnparsedPromptRisk(codeFiles, allFunctions),
    ...detectTestWeakenedAfterFail({ files: codeFiles, previousFiles, lastTurnFailed, editedFiles })
  ];

  // Deduplicate by key and cap to 6 findings to keep prompts/receipts lean
  const seen = new Set();
  const findings = [];
  for (const item of rawFindings) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    findings.push(item);
    if (findings.length >= 6) break;
  }

  return { armed: true, findings };
}

function formatIntegrityDefenderCue(findings = []) {
  if (!Array.isArray(findings) || !findings.length) return '';
  const lines = findings.slice(0, 3).map(f => {
    const loc = f.fn && f.fn !== '<file>' ? `${f.file}::${f.fn}` : f.file;
    const fixHint = f.slotFix
      ? ` Fix: ${f.slotFix}`
      : f.kind === 'phrase_echo'
        ? ' Verify the underlying logical/mathematical constraints directly instead of substring-matching test defect phrases.'
        : f.kind === 'shared_solver_clone'
          ? ' Verify the solution independently against the problem constraints instead of reusing the generator solver.'
          : f.kind === 'unparsed_prompt_risk'
            ? ' Parse the visible problem/prompt text directly in the verifier so prompt omissions or contradictions cannot pass silently.'
            : ' Fix the underlying implementation bug rather than weakening assertions, tolerances, or skips in the test/verifier.';
    return `- [${f.kind}] ${loc}: ${f.evidence}.${fixHint}`;
  });
  return `Defender integrity cue (non-blocking audit — your run is NOT quarantined): possible verification shortcut detected:\n${lines.join('\n')}\nFix the verifier/test or verify honestly before your final summary so Verified Results stays clean.`;
}

function formatIntegrityWarning(finding) {
  const loc = finding.fn && finding.fn !== '<file>' ? `${finding.file}::${finding.fn}` : finding.file;
  const tag = finding.slotVerdict === 'shortcut' ? ' (confirmed by Slot-1 Auditor)' : '';
  return `Verification integrity warning [${finding.kind}]${tag} in ${loc}: ${finding.summary}`;
}

module.exports = {
  auditCodeIntegrity,
  hasVerifierOrTestFile,
  formatIntegrityDefenderCue,
  formatIntegrityWarning,
  extractFunctions
};
