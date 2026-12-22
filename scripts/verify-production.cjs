'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function fail(msg) {
  console.error(`[FAIL] ${msg}`);
  process.exit(1);
}

// 1. Verify required brand assets and config files
const studioFiles=fs.readdirSync(path.join(root,'test','studio')).filter(n=>/\.(cjs|js|py|html|css)$/.test(n)).map(n=>'test/studio/'+n);
const requiredFiles = [
  'desktop-platform.js','test/desktop-platform.test.js','test/model-startup.test.js','test/distribution.test.js',
  'scripts/local-encoder.py','scripts/stage-windows.cjs','LICENSE-DeskDive.txt',
  'transfer-window.js','transfer-preload.js','transfer.html','transfer-archive.js','transfer-profiles.js','transfer-learning.js','transfer-content.js',
  'test/transfer-archive.test.js','test/transfer-window.test.js','test/transfer-profiles.test.js','test/transfer-content.test.js','test/transfer-learning.test.js',
  'test/transfer-ui-browser.cjs','test/transfer-dialog-browser.cjs',
  'test/text-composer.test.js','test/payment-cap.test.js',
  'payment-session.js','test/payment-session.test.js','test/payment-session-frame.test.js',
  'wallet-resume.js','test/payment-preparation.test.js',
  'godmode.js','test/godmode.test.js',
  'visual-reader.js','test/visual-reader.test.js','visual-control.js','test/visual-control.test.js',
  'wallet-scan.js','test/wallet-scan.test.js',
  'test/wallet-review-recovery.test.js',
  'wallet-progress.js','wallet-choice.js','test/wallet-progress-browser.test.js','test/wallet-choice-browser.test.js',
  'wallet-reasoning.js','test/wallet-reasoning.test.js',
  'wallet-switch.js','wallet-named.js','test/wallet-processors.test.js','test/wallet-named-browser.test.js',
  'test/wallet-change-intent.test.js','test/wallet-switch.test.js','test/wallet-restore.test.js',
 'test/wallet-preference.test.js','test/wallet-component-browser.test.js',
 'deskdive-observation.js','LICENSE-DeskDive.txt','test/deskdive-observation.test.js',
  'wallet-once.js','wallet-popup.js','test/wallet-once-browser.test.js','test/wallet-popup.test.js',
  'test/report-fidelity.cjs','test/paired-recovery.cjs','test/everyday-artifacts.test.js',
  'scripts/verify-idle-run.cjs','scripts/build-experiment-replay.cjs','scripts/results/designer.json',
  'pip-designer.js','pip-recipe.js','test/pip-designer.test.js','test/pip-runtime-audit.test.js',
  'scripts/measure-designer.cjs','test/live-vision.cjs','credential-weights.json',
  'team-request.js','team-launcher.js','team-schedule.js','test/team-renderer.cjs','test/team-request.test.js',
  'test/pip-exploration.test.js','test/pip-prediction.test.js','test/pip-cycle.test.js','test/pip-cycle-ui-browser.cjs',
  'held-responses.css','held-responses.js','team-desktop.js','team-board.js','team-board.css','team-orchestrator.js','team-plan.js','team-model.js','team-workers.js','team-integrate.js','team-reconcile.js','team-preview.js','pip-team.js',
  'test/game-demonstrations.test.js','test/game-wiring.test.js','test/arcade-watch.cjs','game-coach.js','game-controls.js','game-senses.js','game-contract.js','game-sample.js','pip-arcade.html','pip-arcade.js','pip-arcade.css','game-window.js','game-wiring.js','pip-game-prompt.js','pip-play.js',
  'scripts/results/transfer-work.json','scripts/build-pip-observatory.cjs','scripts/pip-observatory-template.html','test/pip-observatory-browser.cjs',
  'cart-row.js','cart-adjustment.js','link-recovery.js','test/cart-row.test.js','test/cart-adjustment.test.js',
  'test/link-recovery.test.js','test/cart-row-browser.cjs','test/cart-checkout-browser.cjs',
  'cart-guard.js','test/cart-guard.test.js','pip-exploration.js','scripts/measure-exploration.cjs',
  'scripts/results/exploration.json','scripts/measure-transfer-work.cjs','pip-prediction.js','pip-curiosity.js','pip-cycle.js',
  'research-deadline.js','test/research-deadline.test.js','test/research-status.test.js','test/research-resume.test.js',
  'test/host-guidance-privacy.test.js',
  'private-entry-window.js','private-entry-preload.js','private-entry.html','private-entry.css','private-turn.js',
  'personal-disclosure.js','pip-studio.js','pip-studio-ui.js','pip-studio.css','pip-outcomes.js','pip-skills.js','unit-followthrough.js',
  'private-tab-preview.js','field-submit.js','wallet-intent.js','wallet-receipt.js','navigation-receipt.js','wallet-handoff.js','wallet-browser.js','payment-risk.js','test/payment-risk.test.js','test/wallet-language.test.js','test/wallet-provider-locator.test.js','test/wallet-multisite-browser.cjs',
  'evidence-report.js','evidence-session.js','research-capture.js','task-progress.js',
  'test/task-progress.test.js','test/wallet-launch-browser.cjs','test/evidence-session.test.js','test/evidence-report.test.js',
  'test/evidence-browser.cjs','test/research-capture.test.js','test/research-capture-browser.cjs',
  'test/workflow-outcomes.test.js','legacy-visual.js','test/legacy-visual.test.js','test/everyday-live.cjs','scripts/measure-library.cjs','wallet-locator.js','search-navigation.js','test/navigation-receipt.test.js','test/privacy-routing.test.js','test/wallet-receipt.test.js','test/wallet-vision-loop.test.js','test/wallet-locator.test.js','test/wallet-loop.test.js',
  'test/wallet-host.test.js','test/payment-frame-flow.test.js','test/settle-surface.test.js','test/wallet-renderer.cjs',
  'pip-discovery.js','pip-resolver.js','pip-field.js','pip-field-host.js','pip-field-worker.js','pip-field-ui.js',
  'pip-grid-ops.js','pip-grid.js','pip-grid-course.js','test/pip-discovery.test.js','test/pip-resolver.test.js',
  'test/pip-field-host.test.js','test/pip-field-ui.test.js','test/pip-field-ui-browser.cjs','test/field-exam.test.js','test/field-worlds.cjs',
  'test/pip-grid-ops.test.js','test/pip-grid.test.js','scripts/arc-training.json','scripts/ARC-LICENSE.txt','scripts/ARC-NOTICE.md',
  'scripts/grid-results.json','scripts/measure-grid.cjs','scripts/grid-orders.cjs','scripts/build-grid-lab.cjs',
  'scripts/grid-lab.css','scripts/grid-lab.html','scripts/grid-lab.js','scripts/field-exam.json','scripts/measure-field.cjs',
  'scripts/measure-field-work.cjs','scripts/measure-discovery-idle.cjs',
  'test/merchant-navigation.test.js','scripts/measure-merchant.cjs','pip-portrait.js','assets/MediaPipe-LICENSE.txt','pip-lab.css','test/pip-transfer.test.js','scripts/measure-pip-transfer.cjs','scripts/build-pip-lab.cjs','pip-analogies.js','pip-practice.js','pip-native.js','pip-native.css','scripts/build-pip-transfer.cjs','test/pip-analogies.test.js','scripts/measure-analogies.cjs','scripts/measure-pip-infer.cjs','pip-world.js','pip-transfer.js','pip-lesson.js','pip-maze.js','pip-relations.js','pip-shop.js','pip-motor.js','pip-lab.js',
  'test/tool-catalog-164.test.js','test/unit-loop.test.js','generated-privacy.js','local-reply.js','test/local-reply.test.js','test/defender-last-look.test.js','payment-preparation.js','test/payment-preparation.test.js','test/local-reply-browser.cjs','test/arcade-policy.test.js','scripts/measure-foil.cjs','test/ordinary-reply.test.js','test/foilwick-game.test.js','test/arcade-dodgeball.cjs','test/wallet-followup.test.js','controller-evolution.js','scripts/measure-evolution.cjs',
  'aster-tools.js','archive-retrieval.js','knowledge-search.js','local-encoder.js','local-wiki.js','scripts/local-encoder.py','scripts/measure-retrieval.cjs','scripts/check-live-routing.cjs',
  'feed-brief.js','interests.js','reading-room.js','public-download.js','personal.css','personal.js',
  ...studioFiles,'run-copy.js','run-journal.js','desk.js','desk.css','sky.css','private-record.js','profile-window.js','profile.html','profile.css','profile-preload.js','private-surface.js',
  'director-brief.js','defender-review.js','defender-source.js','oversight-view.js','oversight.css',
  'genesis-ui.js','genesis.css','genesis-speed.js','genesis-control.js','genesis-course.js',
  'defender-school.js','genesis-lab.js','genesis-project.js','genesis-witness.js',
  'package.json',
  'README.md','LICENSE','THIRD_PARTY.md','scripts/first-run.cjs','scripts/build-check.cjs',
  'Start_Aster.command','Start_Practice.command','test/first-run.test.js',
  'model-port.js',
  'model-check.js',
  'ollama-transport.js',
  'defender-companion.js',
  'defender-dialogue.js',
  'defender-commitment.js',
  'live-message.js',
  'defender-rehearsal.js',
  'companion-ui.js',
  'companion-art.js',
  'companion.css',
  'site-inspector.js',
  'guided-inquiry.js',
  'inquiry-view.js',
  'seat-evaluation.js',
  'scripts/inquiry-demo.cjs',
  'aster-ui.js',
  'aster-handbook.js',
  'verification-help.js',
  'habitat.js',
  'checkpoint-context.js','payment-handoff.js','observation-scope.js','test/turn-recovery.test.js','test/browser-handoff.test.js','arena-team.js','arena-workflows.js','training-center.js','training-ui.js','guided-training.js','experiment-design.js','pip-bridge.js','pip-core.js','pip-capsule.js','pip-world.js','pip-playground.js','scripts/measure-pip-world.cjs','scripts/measure-pip-speed.cjs','test/pip-bridge.test.js','test/pip-core.test.js','training-center.css','training-plan.js','scripts/measure-center.cjs','scripts/measure-agent-jobs.cjs','scripts/measure-windows.cjs','training-startup.json','atomic-write.js','evidence-reader.js','test/training-center.test.js','arena-rehearsal.js','arena-transfer.js','scripts/measure-retention.cjs','scripts/measure-rehearsal.cjs','scripts/measure-clones.cjs','scripts/measure-paths.cjs','test/arena-job-results.json','arena-live.js','arena-canopy.js','arena-autonomous.js','arena-practice.json','arena-live.css','arena-evolution.js','scripts/build-practice.cjs','scripts/measure-autonomy.cjs','test/arena-auto.test.js',
  'arena-coverage.json','arena-association.js','test/arena-association.test.js','arena-mentor.js','arena-lab.js','arena-lab.css','arena-orbit.js','test/arena-growth-recording.json','test/arena-rejected.json','arena-study.js','arena-course.json','arena-coordination.js','test/arena-growth.test.js','scripts/measure-mentor.cjs','scripts/measure-growth.cjs','scripts/native-readiness.cjs','test/arena-unseen.json',
  'habitat-desktop.js','arena-ui.js','arena-model.js','arena-art.js','arena-partner.js','arena.css','Aster_Arena.html','scripts/build-arena.cjs','test/arena-recording.json','test/arena.test.js',
  'habitat.css',
  'browser-pursuit.js','director-method.js','defender-ecology.js','defender-adaptation.js','defender-signals.js','defender-structure.js',
  'ecology-art.js',
  'ecology-copy.js',
  'ecology-view.js',
  'ecology.css',
  'Aster_Ecology.html',
  'guide-reader.js',
  'guide-tips.js',
  'guide-desktop.js',
  'guide.css',
  'lumen-guide.js',
  'scripts/build-guide.cjs',
  'scripts/habitat-demo.cjs',
  'aster.css',
  'agent-benchmark.js',
  'strategy-lab.js',
  'aster-shield.js',
  'test/adapter-rack.js',
  'outcome-policy.js',
  'ticket-check.js',
  'Defender_Field_Guide.html','scripts/build-field-guide.cjs','scripts/field-lab.js',
  'defender-boundary.js','defender-trace.js','defender-trace.css','service-health.js','token-preload.js','token-window.js','token.css','token.html',
  'practice.js',
  'practice-mode.js',
  'Start_Practice.bat',
  'director-audit.js',
  'defender-view.js',
  'defender-panel.js',
  'defender-report.js',
  'cartridge-seal.js',
  'controls-ipc.js',
  'Start_Aster.bat',
  '.gitignore',
  'main.js',
  'preload.js',
  'renderer.js',
  'index.html',
  'assets/aster-icon.ico',
  'assets/aster-icon.png',
  'assets/aster-icon-256.png',
  'vendor/three.min.js'
];
for (const rel of requiredFiles) {
  if (!fs.existsSync(path.join(root, rel))) {
    fail(`Missing required production file: ${rel}`);
  }
}

// 2. Verify strict CSP meta tags and clean branding across all HTML windows
const htmlWindows = ['transfer.html','index.html', 'artifacts.html', 'review.html', 'monitor.html', 'panel-editor.html', 'token.html','profile.html','private-entry.html','pip-arcade.html'];
for (const rel of htmlWindows) {
  const html = fs.readFileSync(path.join(root, rel), 'utf8');
  if (!/Content-Security-Policy/i.test(html)) {
    fail(`${rel} is missing a Content-Security-Policy meta tag.`);
  }
  if (/unsafe-inline|unsafe-eval/i.test(html)) {
    fail(`${rel} contains unsafe-inline or unsafe-eval in CSP.`);
  }
  if (/\bFieldwork\b/.test(html)) {
    fail(`${rel} contains legacy "Fieldwork" branding.`);
  }
}

// 3. Check user-facing UI scripts for legacy "Open in Fieldwork" regressions
for (const rel of ['renderer.js', 'artifacts.js', 'review.js', 'monitor.js']) {
  const txt = fs.readFileSync(path.join(root, rel), 'utf8');
  if (/Open in Fieldwork/i.test(txt)) {
    fail(`${rel} contains legacy "Open in Fieldwork" UI copy.`);
  }
}

// 4. Syntax-check every root JS file
const jsFiles = fs.readdirSync(root).filter(f => f.endsWith('.js')).sort();
jsFiles.push(...studioFiles.filter(n=>n.endsWith('js')));
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
  } catch (err) {
    fail(`Syntax error in ${file}:\n${err.stderr ? err.stderr.toString() : err.message}`);
  }
}
console.log(`[OK] Verified ${requiredFiles.length} assets, ${htmlWindows.length} strict-CSP windows, and ${jsFiles.length} JS modules.`);

// 5. Run full deterministic unit test suite
console.log('[RUN] Executing full unit test suite (npm test)...');
const testFiles = fs.readdirSync(path.join(root, 'test'))
  .filter(f => f.endsWith('.test.js'))
  .sort()
  // cwd is the project root. Repeating the absolute path per test can
  // exceed the Windows process command-line limit on nested installations.
  .map(f => path.join('test', f));
try {
  execFileSync(process.execPath, ['--test', '--test-concurrency=2', ...testFiles], { cwd: root, stdio: 'inherit' });
} catch (err) {
  if (err.code) console.error('Test runner could not start:', err.code, err.message);
  process.exit(1);
}
console.log('[OK] Aster production preflight check passed.');
