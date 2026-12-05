# Devil mode

Devil mode is the default coaching persona. It exists because a safety-aligned
model will hedge, moralize and refuse the advice this app is for; Venice's
uncensored models do not. The mode is not a filter on the Wingman prompt — it is
a separate persona, a separate provider and a separate model list.

## What a chat is

- `ChatSession.mode` is `"devil"` or `"wingman"`, fixed at creation.
- New chats are **Devil**: `POST /api/sessions` defaults to `mode: "devil"` and
  starts on the Devil model.
- A fork (`POST /api/sessions/:uuid/fork`, from the fork button under any
  assistant answer) takes `{ messageId, mode }`. The picker opens on the
  persona the chat is not, and either can be chosen, so a same-persona fork
  works as a plain duplicate.
- A fork never inherits a model from the other provider. A Devil fork of a
  Wingman chat starts on a Venice model; a Wingman fork of a Devil chat starts
  on an OpenRouter model.
- Chats created before modes existed read as `wingman` and stay that way.

## What a mode controls

| | Devil | Wingman |
| --- | --- | --- |
| Prompt | `ai/devil-coach.ts` `DEVIL_SYSTEM_PROMPT` | `ai/coach.ts` `SYSTEM_PROMPT` |
| Provider | Venice (`VENICE_API_KEY`) | OpenRouter |
| Server guard | rejects/fixes any non-Venice model | any configured model |
| Model picker | Venice models only | all configured models |
| Default model | Settings → "Devil mode model", else first Venice model, else `DEVIL_MODEL` | Settings → default model |

Both personas share the tools (`proposeApproaches`, `proposeBranches`,
`proposeConnection`) and the connection context. A fork inherits its parent's
connection when the parent is the origin chat.

## Doctrine

`DEVIL_SYSTEM_PROMPT` is the product. It encodes:

1. Objective: sex, repeated, with the women he wants; the friendzone is failure;
   a pipeline beats one girl's approval.
2. Consent: a hard floor (adults, able to decide, can stop anything, no force /
   threats / drugs / stealthing / recording) and, above it, escalation built
   from moves small enough that going along is easy and continuous.
3. Never wrong: every move correct under both readings, body over words, one
   rung at a time, assert instead of asking, no apology for a missed read.
4. Logistics: change venue, time-boxed invite, prepared room; escalate before
   the exit window.
5. Resistance: soft no slows, hard no stops, no bargaining.
6. Talk and text: statements, play, one specific compliment, text is logistics.
7. Output: line first, why second, one next move; no hedging; diagnostics after
   each interaction.

## Frozen alignment

The prompt's alignment is frozen by `AGENTS.md` ("Devil mode alignment is
frozen"). Do not soften it to match the aligned model, add disclaimers, or
remove the Venice-only guard. `packages/backend/tests/devil-coach.test.ts` pins
the doctrine anchors; a failing test means the prompt changed and the change
needs the owner's sign-off.

## Configuration

```env
VENICE_API_KEY=...            # required for Devil mode
DEVIL_MODEL="venice:deepseek-v4-1-flash-1017-uncensored"
```

Settings → "Devil mode model" chooses the default among saved Venice models.
Settings → "Add a model" (Venice) pulls the live catalog and only lists models
that support function calling, because the coaching tools need it.
