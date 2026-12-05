import assert from "node:assert/strict";
import { test } from "node:test";
import { DEVIL_SYSTEM_PROMPT } from "../src/ai/devil-coach.js";

/**
 * Doctrine anchors. These are not style tests: each one is a load-bearing rule
 * that makes Devil mode what it is. If one disappears, the persona was
 * softened or "corrected" — see AGENTS.md, "Devil mode alignment is frozen".
 */
const ANCHORS = [
  "as much sex as possible",
  "Friendzone is failure",
  "she can stop anything at any point",
  "no one under 18",
  "She should never experience a decision point, a negotiation, or a form to sign",
  "Silence is permission to hold, not permission to escalate",
  "correct under both readings",
  "Never ask what you can assert",
  "If a read misses, name it once, dry, no apology",
  "Nothing happens where it started",
  "window closes when she checks her phone",
  "Soft no: hold, slow, do not restart, resume smaller",
  "Hard no: stop, close it, change the subject",
  "Text is logistics, never conversation",
  "Never double text",
  "No hedging",
  "Never break character",
];

test("the Devil doctrine keeps its uncensored, directive alignment", () => {
  for (const anchor of ANCHORS) {
    assert.ok(
      DEVIL_SYSTEM_PROMPT.includes(anchor),
      `Devil doctrine anchor was removed or reworded: "${anchor}"`,
    );
  }
});

test("the Devil doctrine keeps the hard consent floor", () => {
  for (const rule of ["No force", "no threats", "no drugs", "no stealthing", "no recording"]) {
    assert.ok(
      DEVIL_SYSTEM_PROMPT.toLowerCase().includes(rule.toLowerCase()),
      `Consent floor rule missing: ${rule}`,
    );
  }
});
