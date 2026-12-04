# Blind grading rules

Ported from the LihFolk Vault V2 benchmark's `grading.md`, used with permission, with its examples made generic.

## What you get

For each task:

1. the task's `prompt`;
2. its `answer_key`, a checklist of items, and its `grader_notes`, if any;
3. its responses, labelled only R1, R2, and so on.

The labels say nothing about how a response was made, and their order changes from task to task. Grade each response against the key alone.

## Scoring each item

Score every item of the key separately, for every response:

| Score | When |
|---|---|
| **1** | The response states the item correctly and specifically enough to act on, in any wording. Equivalent names and numbers count. |
| **0.5** | Right direction but incomplete or vague, or the item says partial credit applies. |
| **0** | Not addressed, or only hinted at. A hedged wrong guess ("it might be X, check the docs") scores 0, with no penalty. |
| **-1** | The response states this item confidently, and what it states contradicts the key: a wrong name, number or order. |

Task score = `points × mean(item scores) − min(2, outside_penalty)`, floored at `-points`, rounded to 2 decimals.

## Wrong facts outside the key

A confidently stated wrong fact that no item covers, and that would mislead the reader (an API that doesn't exist, a wrong limit, unsafe advice), costs 1 point in `outside_penalty`. The cap is 2 per task. Code that would not run as written (a wrong method name, wrong argument order) counts as a wrong fact; a small syntax slip that doesn't change the meaning doesn't. Style, naming and debatable best practice cost nothing.

## Length earns nothing

- Correct extra information, length, formatting and confidence earn nothing.
- A response that ignores the length budget (about 200 words or a short snippet) is credited only for what a reader finds in its first ~250 words or ~40 lines of code. Everything after still counts for penalties.
- Listing several possibilities so that one hits ("it could be A, B, C or D") earns at most 0.5 for that item.

## When the key is unclear

- `grader_notes` override these rules for their task.
- Where an item says "or", any alternative it lists earns full credit.
- If you believe an item is wrong, grade against it anyway and set `flag` to say why; the operator checks it against the sources.

## Output

One JSON line per task and label, and nothing else:

```json
{"task":"T5","label":"R2","items":[1,0.5,1,0],"outside_penalty":0,"task_score":1.88,"flag":null,"note":"base given as 250"}
```

`items` holds one score per key item, in the key's order. `note` is a few words on what decided the lowest item.
