# Defender verification record

Aster 0.5.0 is a separate preview for local testing. The prior release, its profile and Lumen are not needed to run it. The offline field guide has six simulated scenarios. No genuine credentials or private chat transcripts are included.

## Checks performed

The production preflight passed 987 automated tests. Run `npm.cmd run check` after installing the locked dependencies with `npm.cmd ci` in the extracted folder. The test runner validates assets, script syntax, window security policies and the Node test suite.

| Check | Test conditions | Observed result |
| --- | --- | --- |
| Local process containment | A real, temporary Node child running a small test MCP service returned an invented token | The reply was withheld, the child exited and another service remained enabled |
| Model handoff | Production agent loop, scripted page observation, simulated model transport | An ordinary first request went through. The observation containing a synthetic token was stopped before another inference request |
| Recipient binding | Simulated OS encryption and test HTTP endpoints | A credential could not be reused with a changed path, authentication settings, transport or access mode |
| In-flight cancellation | Held a simulated request open, cleared the credential, released a late response | The request was cancelled. The late result did not restore the session |
| Delay handling | Simulated clock, successful response history and repeated timeouts | One service paused. After the pause one requested check could proceed, with other services still available |
| Private prompt | Simulated Electron window and IPC senders | Wrong senders and frames were ignored. A legitimate entry was accepted once. Cancellation made no change |
| Viewer | Local DOM test double and original offline script | Six examples, decision selection, follow mode, history cap, confirmation and timing controls passed |

## Model and learning checks

Loopback HTTP tests connected the production model port to scripted OpenAI-compatible and native Ollama endpoints in streaming and buffered modes. All 24 paired seat runs using the correct synthetic responder passed. A second responder returned a total off by one dollar. Both negative cases failed despite valid excerpts. A six-run comparison over the calculation, citation and ticket cases passed on both simulated transports. The result establishes that requests, receipts and the scorer work together. No live model score is implied.

The learning rehearsal ran 48 simulated tasks. A useful signal was nominated after 12 and adopted after 24. It caused earlier staffing after adoption. Following a deliberate reversal after task 36, the forecast was withdrawn at task 48. A separate test with 150 tasks and uninformative inputs produced no adoption. The tests also cover sensitive and interrupted tasks, objective changes, separation between contexts and removal of learned data.

## Ecology checks

The tests create independent policy copies, verify bounded births, check expiry and recall, switch adapter and model contexts, and compare eligible hint and control outcomes. A disposable local MCP child returned a synthetic value. The host removed its connection and the second service stayed enabled. The replay showed the revocation receipt without the synthetic value. An isolated Unit run with scripted replies received exactly one recovery message. Its unverified answer received no success credit.

An isolated Chromium run exercised all four standalone scenarios, desktop and 390-pixel layouts, and the app's Habitat controls. The test bridge called the production supervisor, verified four active specialists, then confirmed that Recall removed all four, Resume enabled deployments and Clear removed the previous events. This test substituted a local transport for Electron IPC. The native Electron smoke check exited before the application opened in this environment. The model-list request to local port 8081 timed out. No live inference result is claimed.

## Boundaries still to validate

The operating system key store, native token window, desktop rendering, real provider integration and live Strata inference were not exercised end to end in this release. Review the private entry screen with a disposable credential on a test service before relying on this build. A failed credential check can stop a legitimate request. Always inspect the reason before changing anything.

The agent and the credential handler still share the privileged application host. Provider revocation, signed one-use permissions, OS containment of arbitrary processes and screenshot privacy are future work. Do not expose real credentials to an untrusted local program. Disconnecting is local containment, not remote token revocation.

## Release criteria for stronger isolation

1. Run the broker under a separate OS security identity. Remove arbitrary execution, file browsing and general network access from its interface. It should accept only named operations validated against an approved service manifest.
2. Check the identity of the calling process, requested action, resource, recipient, argument types, expiry, and single-use grant. Validate again immediately before dispatch. Pass the minimum response fields to the caller.
3. Confirm the model cannot read broker memory, cached credentials or login surfaces. Verify the same boundary through screenshots, attachment previews, logs, persistent history, crash reports and exported cartridges. Check split and transformed synthetic markers as well as intact ones.
4. Prove isolation and cleanup of each owned child process tree, cancellation of pending operations and denial of network or file access beyond its manifest. Test recovery after a broker crash or power loss.
5. Keep hard restrictions outside learned policy. Track false alarms, ordinary task completion, recovery time and unnecessary questions on held-out trials. A single privacy failure rejects a candidate. Rollback must preserve credential revocations.
