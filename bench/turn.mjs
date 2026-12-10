// Reads what `claude -p --output-format stream-json --verbose` prints: one JSON event a line, ending in a result event.
// The reply is every text the main agent wrote in the turn, not its last message alone: an agent that waits on a
// background lookup may answer before the lookup replies and only add to that answer after it. Null when no result
// event came.
export function readTurn(out) {
  const texts = [];
  let result = null;
  for (const line of out.split('\n')) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.type === 'result') result = e;
    // An event with an error field carries the API's error text, not the agent's words.
    else if (e?.type === 'assistant' && !e.parent_tool_use_id && !e.error && Array.isArray(e.message?.content)) {
      for (const b of e.message.content) if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) texts.push(b.text);
    }
  }
  return result && { ...result, text: texts.length ? texts.join('\n\n') : result.result ?? '', tokens: tokensOf(result) };
}

// The last result event's `usage` is its last model call alone, while `modelUsage` sums every call of the run, the
// subagents' too, as `total_cost_usd` does.
function tokensOf(r) {
  const models = r.modelUsage && typeof r.modelUsage === 'object' ? Object.values(r.modelUsage) : [];
  if (models.length) return models.reduce((s, m) => s + (m.inputTokens ?? 0) + (m.outputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0), 0);
  const u = r.usage ?? {};
  return (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
}
