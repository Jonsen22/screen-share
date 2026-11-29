---
name: swarm-orchestrator
description: >-
  Orchestrate multi-agent feature development on the screen-share repository using
  the 5-role swarm pipeline (researcher, planner, coder, tester, reviewer). Use
  this skill whenever the user asks to "be an orchestrator", "use the
  orchestrator", "call the subagents", or execute a roadmap item with the swarm.
---

# Screen-Share Swarm Orchestrator

Run a structured 5-role swarm pipeline on an isolated git feature branch so every feature is researched, architected, implemented, tested, and security/edge-case reviewed before merge.

## 1. Roster & Model Assignments

Check `swarm(action="status")` first to pick a clean generation suffix (e.g., `-v1`, `-v2`, ...) that does not collide with previously killed members.

| Role | Name Pattern | Model | Workspace | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| **Researcher** | `researcher-vN` | `gemini-3.8-flash-medium` | `inherit` | Read-only codebase audit, dependency/capability check, edge-case discovery |
| **Planner** | `planner-vN` | `gemini-4-neon-high` | `inherit` | Concrete file-by-file architecture, concurrency/UX edge cases, verification matrix |
| **Coder** | `coder-vN` | `gemini-4-neon-medium` | `inherit` | Implements plan faithfully, runs local build & tests, leaves tree uncommitted |
| **Tester** | `tester-vN` | `gemini-3.8-flash-high` | `inherit` | Runs full build, unit/Rust/integration tests, static DOM/permission/git checks |
| **Reviewer** | `reviewer-vN` | `gemini-4-neon-high` | `inherit` | Deep audit for security, concurrency, Windows/DPI/WebRTC edge cases (`APPROVED` or `CHANGES REQUESTED`) |

## 2. Pipeline Execution Steps

1. **Prepare branch & Swarm UI:**
   - Create a dedicated branch from `main`: `git checkout -b feat/<short-slug>` (on Windows, `.git/` writes require `BypassSandbox: true`).
   - Load the `swarm_pane` skill and title the swarm via `swarm(action="title", title="...")`.
   - Maintain `<appData>/brain/<conversation-id>/.system_generated/swarm/plan.json` whenever workers are added.
   - Maintain a live user checklist with `update_steps`.

2. **Stage 1 — Research (`researcher-vN`):**
   - Spawn `researcher-vN` with requirements, files to inspect, and key edge cases to investigate.
   - Wait reactively with `swarm_wait(since=<seq>, mentions_only=true)`.

3. **Stage 2 — Plan (`planner-vN`):**
   - Spawn `planner-vN` referencing the researcher's board message `#seq`.
   - Require erasable TypeScript syntax (no `enum`) for any pure helper modules so Node `node --test` can test them directly without a transpiler.
   - Wait reactively with `swarm_wait`.

4. **Stage 3 — Implement (`coder-vN`):**
   - Spawn `coder-vN` referencing the planner's board message `#seq`.
   - Instruct `coder-vN` NOT to commit or push, and to verify locally before posting.
   - Wait reactively with `swarm_wait`.

5. **Stage 4 — Verify & Review in Parallel (`tester-vN` + `reviewer-vN`):**
   - Spawn `tester-vN` and `reviewer-vN` in parallel referencing the plan and coder summary.
   - Wait for both reports via `swarm_wait`.
   - **Review-Fix Loop:** If `reviewer-vN` returns `CHANGES REQUESTED`, post the exact required fixes to `@coder-vN`, ask `@coder-vN` to re-verify and tag `@coordinator`, `@tester-vN`, and `@reviewer-vN`, and repeat until `reviewer-vN` returns **`APPROVED`** and `tester-vN` reports **ALL PASS**.

6. **Stage 5 — Commit & Present to User:**
   - Commit the verified changes cleanly on `feat/<short-slug>` (never stage untracked `ROADMAP.md` unless requested).
   - Keep `waiting` workers parked (zero token cost) until the user approves merge; include `[Open the Swarm UI](sidecar://swarm/swarm_board/?auto_open=false)` on its own line at the end of the reply.

7. **Stage 6 — Merge, Cleanup & Optional Release (on User Approval):**
   - Fast-forward merge into `main`: `git checkout main`, `git merge --ff-only feat/<short-slug>`, `git push origin main`, `git branch -d feat/<short-slug>`.
   - Kill all generation workers with `swarm(action="kill", name="...")`.
   - If releasing a new version `vX.Y.Z`:
     1. Add `## [vX.Y.Z] - YYYY-MM-DD` to the top of `CHANGELOG.md`.
     2. Bump version across `app/package.json`, `app/package-lock.json`, `app/src-tauri/Cargo.toml`, `app/src-tauri/tauri.conf.json`, `app/src-tauri/src/discord.rs`, `signaling-server/package.json`, `signaling-server/package-lock.json`, and `signaling-server/server.mjs` (`LATEST_APP_VERSION`).
     3. Run `cargo check --offline --manifest-path app/src-tauri/Cargo.toml` (updates `Cargo.lock`), `& "C:\Program Files\nodejs\npm.cmd" --prefix app run build`, `node --test app/tests/*.test.mjs`, `node scripts/extract-release-notes.mjs vX.Y.Z --include-installer-note`, and `node --check signaling-server/server.mjs`.
     4. Commit, create annotated tag `git tag -a vX.Y.Z -m "..."`, and `git push origin main vX.Y.Z`.

## 3. Repository & Windows Constraints

- **Zero Database / $0 Hosting:** Every feature must run purely via P2P WebRTC/DataChannels, local Tauri/Windows APIs, `localStorage`, or ephemeral in-memory signaling state.
- **PowerShell `npm`:** Always invoke `& "C:\Program Files\nodejs\npm.cmd"` instead of `npm` (`npm.ps1` is blocked by execution policy).
- **Sandbox vs Unsandboxed:** Run builds (`npm.cmd run build`), offline Cargo (`cargo check --offline`, `cargo test --offline`), and unit tests (`node --test`) inside the sandbox. Use `BypassSandbox: true` only for `.git/` writes, network package installs (`npm install` / `cargo fetch`), and loopback TCP integration tests.
- **Private Key Hygiene:** Never read, copy, or commit `%USERPROFILE%\.tauri\screen-share.key`.
