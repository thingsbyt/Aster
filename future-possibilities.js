(function(root) {
  const FUTURE_POSSIBILITIES = Object.freeze([
    Object.freeze({
      id: 'burst-teaching-modular-adapters',
      menuLabel: 'Burst Teaching & Modular Adapters',
      shortSubtitle: '3-Cartridge Modular Stack on one frozen GGUF',
      status: 'Future Roadmap · Read-only',
      title: 'Burst Teaching & Modular Adapters',
      tagline: 'The 3-Cartridge Modular Stack on a frozen local GGUF',
      coreConcept: 'Split facts, skills, and reasoning depth into swappable sidecar files around one frozen base GGUF instead of jamming everything into one LoRA or dense weights.',
      cartridges: Object.freeze([
        Object.freeze({
          number: 1,
          badge: 'Cartridge 1 · Facts',
          title: 'Burst Fact Memory — N-gram / Engram Tables & Sparse Overlays',
          readiness: 'Experimental sidecar',
          readinessTone: 'experimental',
          summary: 'Pair Qwen4-35B-A3B’s 20.5B per-layer n-gram table (--ple, 40.96 GB BF16 / 21.76 GB Q8_0 on SSD/RAM, zero VRAM, 16 row lookups per token) with ENGRAFT / User-as-Engram / EngramEdit-style tiny sparse row overlays to teach bursts of facts without touching base weights.',
          specs: Object.freeze([
            '20.5B per-layer n-gram table (--ple)',
            '40.96 GB BF16 / 21.76 GB Q8_0 on SSD/RAM',
            'Zero VRAM overhead · 16 row lookups/token',
            'Sparse row overlays (ENGRAFT / User-as-Engram / EngramEdit)'
          ]),
          caveats: Object.freeze([
            'Lexical and language rigidity: exact n-gram lookup keys can miss paraphrases or cross-language rewording.',
            'Same-subject n-gram row contention when dense fact bursts collide on overlapping token hashes.'
          ])
        }),
        Object.freeze({
          number: 2,
          badge: 'Cartridge 2 · Skills & Modes',
          title: 'Burst Skills & Modes — aLoRA & Control Vectors',
          readiness: 'Ready in upstream llama-server',
          readinessTone: 'ready',
          summary: 'Use Activated LoRA (aLoRA) GGUFs that hot-swap mid-chat on invocation tokens without wiping the KV cache, combined with kilobyte-scale per-request control vectors for rapid style, rigor, or skepticism nudges.',
          specs: Object.freeze([
            'Ready in upstream llama-server',
            'Mid-chat invocation-token hot-swap',
            'Preserves live KV cache (no full re-prefill)',
            'Kilobyte-scale per-request control vectors'
          ]),
          caveats: Object.freeze([
            'Adapters stay tied to a matching frozen base GGUF; poorly scoped invocation tokens or overly strong control-vector scales can bleed into unrelated turns.'
          ])
        }),
        Object.freeze({
          number: 3,
          badge: 'Cartridge 3 · Latent Reasoning',
          title: 'Burst Latent Reasoning — Loop Sidecars',
          readiness: 'Sidecar bridge',
          readinessTone: 'tradeoff',
          summary: 'Attach tiny zero-LoRA recurrent-depth bridges such as Looped-Qwen4-35B-A3B v2.2 (94 MB F32 GGUF / 24 MB MLX via --shard) that loop core layers 12–27 for 2–3 passes before emitting output tokens.',
          specs: Object.freeze([
            'Looped-Qwen4-35B-A3B v2.2 bridge',
            '94 MB F32 GGUF / 24 MB MLX via --shard',
            'Zero LoRA · loops core layers 12–27 (2–3 passes)',
            '~50% fewer thinking tokens on agent, tool-use & bug-fix turns'
          ]),
          caveats: Object.freeze([
            'Candid trade-off: roughly halves thinking tokens on agent, tool-use, and bug-fix turns, while tying plain Qwen4 overall and running ~1.8× slower on open-ended math and competition coding.'
          ])
        })
      ]),
      watchlist: Object.freeze({
        title: 'Watchlist / Not Ready Yet',
        items: Object.freeze([
          Object.freeze({
            name: 'Single-pass hypernetworks (Doc-to-LoRA, SHINE)',
            status: 'Hold off',
            reason: 'Hold off for multi-document factual memory due to cross-document distractor interference and strong-prior override failures.'
          })
        ])
      }),
      roadmap: Object.freeze({
        title: 'Planned Aster Integration Path',
        notice: 'Future roadmap only — read-only architecture brief with no live toggles or stubbed controls.',
        steps: Object.freeze([
          Object.freeze({
            key: 'a',
            title: 'Wire aLoRA & control-vector per-request burst toggles into llama-server',
            detail: 'Select task-scoped skills and KB-scale style/skepticism nudges per request while keeping the KV prefix cache hot.'
          }),
          Object.freeze({
            key: 'b',
            title: 'Selective loop-pass routing (3 passes vs 1 pass)',
            detail: 'Route 3 recurrent passes for agent, tool-use, and bug-fix turns while dropping back to 1 pass for open-ended math and competition coding.'
          }),
          Object.freeze({
            key: 'c',
            title: 'Experimental sparse --ple fact-overlay lab',
            detail: 'Prototype reversible tiny sparse row overlays against Qwen4’s --ple table with explicit citation and paraphrase-recall verification.'
          })
        ])
      })
    }),
    Object.freeze({
      id: 'defender-to-director-partridge-ecosystem',
      menuLabel: 'From Defender to Director & Partridge Ecosystem',
      shortSubtitle: 'Executive intelligence, Micro-Lab cartridge duels & safety guardrails',
      status: 'Future Roadmap · Read-only',
      countLabel: 'pillars',
      gridLabel: 'Executive-intelligence and Partridge ecosystem pillars',
      title: 'From Defender to Director & Partridge Ecosystem',
      tagline: 'Pairing LLM semantic intelligence with fast, non-injectable executive intelligence',
      coreConcept: 'Evolve Defender from single-turn safety and stall reflexes into a zero-token executive Director that orchestrates strategy, compute pacing, and modular sidecars across whole missions—while portable, privacy-scrubbed .partridge.json cartridges let different users raise, duel, and share verified operational intelligence without exposing private data.',
      cartridges: Object.freeze([
        Object.freeze({
          number: 1,
          badge: 'Pillar 1 · Executive Control',
          title: 'From Reactive Defender to Mission Director',
          readiness: 'Next evolution',
          readinessTone: 'experimental',
          summary: 'Climb from turn-by-turn brainstem reflexes (SNAP_EYES, METABOLIC_FOLD, CIRCUIT_PIVOT) to whole-mission orchestration: choosing opening posture before a run, pacing reasoning budgets and Slot-1 specialists during a run, and scoring multi-step macro-playbooks ("options" / Turchin Stage 4) in telemetry space—never reading untrusted page prose.',
          specs: Object.freeze([
            'Zero-token executive telemetry controller',
            'Episode-level credit assignment',
            'Macro-playbooks ("options" / Turchin Stage 4)',
            'Before-session posture + dynamic compute pacing'
          ]),
          caveats: Object.freeze([
            'A flat turn-by-turn actor-critic over ~20 sensory signals hits a strategic ceiling unless upgraded with episode-level credit assignment and hierarchical macro-actions.',
            'Must never turn into a slow second LLM nagging the first; its advantage is microsecond, non-injectable control grounded in measurable progress.'
          ])
        }),
        Object.freeze({
          number: 2,
          badge: 'Pillar 2 · Cartridge Ecosystem',
          title: 'Portable .partridge.json Wisdom & Micro-Lab Duels',
          readiness: 'Foundation live',
          readinessTone: 'ready',
          summary: 'Different people raise genuinely distinct Partridges—systems coders (empirical-first), deep web researchers (parallel triage & citation discipline), 3D/visual builders (polish caps), and strict ops. Importing a community .partridge.json runs a local zero-token Micro-Lab A/B duel against your own anonymized retrospective logs before adopting any winning traits.',
          specs: Object.freeze([
            'Privacy-scrubbed .partridge.json (zero URLs/PII/secrets)',
            'Local zero-token Micro-Lab A/B duel (~50–150 ms)',
            'Selective trait blend + candidate-only imported rules',
            'Carries forward across future models (Qwen 5, etc.)'
          ]),
          caveats: Object.freeze([
            'Community cartridges tuned for one model’s quirks (e.g., Qwen 4 over-thinking mechanical turns) can over-clamp a different model unless calibrated locally first.',
            'Never grant blind plug-and-play authority: every imported cartridge must pass SHA-256 verification, all 4 red-team safety invariants, and local replay trials.'
          ])
        }),
        Object.freeze({
          number: 3,
          badge: 'Pillar 3 · Modular Conductor',
          title: 'Director Over Swappable Base-Model Sidecars',
          readiness: 'Future architecture',
          readinessTone: 'tradeoff',
          summary: 'Connect Director’s learned executive posture directly to the 3-Cartridge Modular Stack around a frozen local GGUF—deciding turn-by-turn when to hot-swap an aLoRA skill, nudge a kilobyte control vector, run 3 recurrent loop passes vs 1 pass, or query a sparse --ple overlay based on real task outcomes.',
          specs: Object.freeze([
            'Learned conductor for aLoRA & control vectors',
            'Adaptive loop-depth routing (3 passes vs 1 pass)',
            'Model-agnostic telemetry transfer across upgrades',
            'Strict separation: LLM semantics + Director execution'
          ]),
          caveats: Object.freeze([
            'Depends on upstream sidecar hooks (aLoRA / loop-pass routing) and careful attribution so sidecar wins are not confused with base-model variance.'
          ])
        })
      ]),
      watchlist: Object.freeze({
        title: 'Safety Guardrails & Risks to Guard Against',
        items: Object.freeze([
          Object.freeze({
            name: 'Reward hacking (Goodhart’s Law)',
            status: 'Hard guardrail',
            reason: 'Optimizing purely for speed or low friction can train a lazy Director that wraps up at 80% done. Keep Guardian containment masks hard-coded and anchor rewards to verified completion and zero result drift.'
          }),
          Object.freeze({
            name: 'Model-quirk overfitting & blind cartridge trust',
            status: 'Hard guardrail',
            reason: 'Never replace a live Defender wholesale from an external file. Imported .partridge.json bundles stay fail-closed behind SHA-256 checks, 4 red-team safety invariants, local Micro-Lab duels, and candidate-only rules.'
          })
        ])
      }),
      roadmap: Object.freeze({
        title: 'Planned Aster Evolution Path',
        notice: 'Future roadmap only — read-only architecture brief with no live toggles or stubbed controls.',
        steps: Object.freeze([
          Object.freeze({
            key: 'a',
            title: 'Anonymized Replay Ring Buffer & Local Micro-Lab Cartridge Duels',
            detail: 'Persist a bounded ring buffer of anonymized numeric session traces so imported community .partridge.json cartridges duel your current Defender offline before human-approved adoption.'
          }),
          Object.freeze({
            key: 'b',
            title: 'Episode-Level Credit Assignment & Macro-Playbook Director (Turchin Stage 4)',
            detail: 'Upgrade from turn-level reflexes to mission-level posture selection (Empirical-First, Parallel-Research, 2-Slot Specialist Debate, Polish Cap) scored against verified completion and drift audits.'
          }),
          Object.freeze({
            key: 'c',
            title: 'Conductor Bridge to Swappable Local Sidecars',
            detail: 'Let Director’s learned executive state selectively steer per-request aLoRA skills, control-vector scales, and recurrent loop depth on frozen local GGUFs.'
          })
        ])
      })
    }),
    Object.freeze({
      id: 'vram-baton-model-orchestration',
      menuLabel: 'VRAM Baton & One-Model-at-a-Time Orchestration',
      shortSubtitle: 'Bounce safely between Qwen 4, image gen, audio, and specialist models on one GPU',
      status: 'Future Roadmap · Read-only',
      countLabel: 'layers',
      gridLabel: 'VRAM Baton one-model-at-a-time orchestration layers',
      title: 'VRAM Baton & One-Model-at-a-Time Orchestration',
      tagline: 'Full multi-model local studio on a single GPU without VRAM collisions',
      coreConcept: 'Keep strictly one heavy model loaded in VRAM at a time behind a local single-lock Baton Manager. Because Aster persists chat transcripts, project state, and sandbox files on disk, it can cleanly hand off VRAM from Qwen 4 to an image generator, audio model, or alternate LLM, capture outputs straight into the chat sandbox, and return to Qwen 4 without overloading the hardware.',
      cartridges: Object.freeze([
        Object.freeze({
          number: 1,
          badge: 'Layer 1 · GPU Lock',
          title: 'Single-Lock Local Baton Manager',
          readiness: 'Cleanest architecture',
          readinessTone: 'ready',
          summary: 'Run a lightweight loopback router or profile launcher on the GPU host (such as llama-swap or a compact local daemon) that owns a strict one-GPU-process mutex across named profiles (qwen4-strata, image-gen, alt-llm). It waits for active inference to finish, stops Qwen 4 to free 100% of VRAM, runs the target worker, unloads it, and restarts Qwen 4 before signaling Aster ready.',
          specs: Object.freeze([
            'Hard one-model-at-a-time VRAM mutex',
            'Named profiles (Qwen 4, Flux/SDXL, alt LLMs)',
            'Verified teardown & /health readiness wait',
            'Chat history & sandbox files persist on disk across swaps'
          ]),
          caveats: Object.freeze([
            'Reloading a 35B Q6_K model still takes roughly 5 to 20 seconds depending on OS page cache and SSD speed.',
            'Requires clean process shutdown so no orphaned worker holds stale VRAM before the next model loads.'
          ])
        }),
        Object.freeze({
          number: 2,
          badge: 'Layer 2 · Latency & Cache',
          title: 'Batched Handoffs & KV-Cache Preservation',
          readiness: 'High-leverage design',
          readinessTone: 'tradeoff',
          summary: 'Eliminate VRAM ping-pong by batching multi-asset requests into one swap: let Qwen 4 plan all illustrations, diagrams, or 3D textures first, hand the baton to image gen once to render the batch into the chat sandbox, then return to Qwen 4 once. Pair optionally with llama-server slot save/restore to RAM or NVMe so long 30k to 60k token chats avoid full re-prefill after bouncing back.',
          specs: Object.freeze([
            'Batch 1 to 6 media prompts per single GPU swap',
            'Optional Slot-0 KV snapshot to fast RAM/NVMe',
            'Avoids 10 to 30s prompt re-prefill on long chats',
            'Direct handoff back to Qwen 4 for multimodal QA'
          ]),
          caveats: Object.freeze([
            'Unbatched single-turn bouncing wastes reload and re-prefill time; batching is essential for smooth UX.',
            'KV snapshots must stay scoped strictly to the active chat and bounded in disk/RAM size.'
          ])
        }),
        Object.freeze({
          number: 3,
          badge: 'Layer 3 · Hybrid Workers',
          title: 'GPU Baton for Heavy Models, CPU Side-Workers for Light Ones',
          readiness: 'Pragmatic split',
          readinessTone: 'experimental',
          summary: 'Reserve full VRAM baton swaps for heavy GPU models (Flux, SDXL, stable-diffusion.cpp, video, or another 30B+ LLM) while letting tiny utilities (lightweight TTS like Kokoro, small Whisper, or embeddings) run in system RAM on CPU without interrupting Qwen 4. Generated assets land in the chat sandbox for inline display (![caption](sandbox:file.png)) and HTML/3D preview embedding.',
          specs: Object.freeze([
            'Heavy GPU models swap cleanly via Baton',
            'Tiny TTS/STT/embedding workers stay CPU-resident',
            'Direct sandbox PNG/audio drop + inline chat render',
            'Seamless textures & art for interactive HTML/3D builds'
          ]),
          caveats: Object.freeze([
            'CPU side-workers still share system RAM and memory bandwidth with OS page cache, so keep them bounded and on-demand.'
          ])
        })
      ]),
      watchlist: Object.freeze({
        title: 'Safety & Reliability Guardrails',
        items: Object.freeze([
          Object.freeze({
            name: 'VRAM thrashing (ping-pong swaps)',
            status: 'Hard guardrail',
            reason: 'Never let an agent bounce models back and forth on single small turns. Require batched prompts, explicit tool/user handoff, and a cooldown between swaps.'
          }),
          Object.freeze({
            name: 'Orphaned GPU processes & OOM collisions',
            status: 'Hard guardrail',
            reason: 'Enforce a single loopback lock and confirmed process exit before loading the next model so two heavy models can never collide in VRAM.'
          })
        ])
      }),
      roadmap: Object.freeze({
        title: 'Planned Aster Integration Path',
        notice: 'Future roadmap only: read-only architecture brief with no live toggles or stubbed controls.',
        steps: Object.freeze([
          Object.freeze({
            key: 'a',
            title: 'Local VRAM Baton Daemon & Profile Registry',
            detail: 'Add a small loopback manager on the GPU host exposing profile status and single-lock handoffs across Qwen 4, image generation, and alternate local LLMs.'
          }),
          Object.freeze({
            key: 'b',
            title: 'Batched Media Handoff Tool into Chat Sandbox',
            detail: 'Expose a bounded Aster tool that queues a batch of prompts, swaps VRAM once, saves finished PNG or audio files into the chat sandbox for inline viewing and visual QA, then restores Qwen 4.'
          }),
          Object.freeze({
            key: 'c',
            title: 'KV-Slot Snapshot & Header Model Switcher',
            detail: 'Persist Slot-0 KV state across swaps on long sessions and offer a clean header control for manual one-click switching between registered local models.'
          })
        ])
      })
    })
  ]);

  function getFuturePossibility(id) {
    const key = String(id || '').trim();
    return FUTURE_POSSIBILITIES.find(item => item.id === key) || null;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { FUTURE_POSSIBILITIES, getFuturePossibility };
  } else {
    root.FUTURE_POSSIBILITIES = FUTURE_POSSIBILITIES;
    root.getFuturePossibility = getFuturePossibility;
  }
})(globalThis);
