export const inject = ["compaction"]
// Choose a prefix by surface position, never by numeric sequence. The host
// validates tool pairs and commits its own checkpoint, or rejects the range.
export function prefix(session, force) {
  const nodes = session.surface.nodes
  if (nodes.length < 18) return
  const event = i => session.eventAt(nodes[i])
  let last
  for (let i=nodes.length-1; i>=0; i--) {
    if (event(i)?.type === "assistant/message") { last = event(i).data; break }
  }
  const usage = last?.usage
  const stuck = usage?.outputTokens === 1 && last?.message?.source?.replayState?.response?.stopReason === "length"
  if (!force && !stuck && !(usage?.totalTokens >= 340000)) return
  const start = event(0)?.type === "system/message" ? 1 : 0
  const limit = Math.min(nodes.length-9, Math.floor(nodes.length/3))
  for (let i=limit; i>=start+4; i--) {
    const e = event(i)
    if (e?.type === "assistant/message" && e.data.message?.source?.replayState?.response?.stopReason === "stop") return [nodes[start],nodes[i]]
    if (e?.type === "tool/result" && event(i+1)?.type === "user/message") return [nodes[start],nodes[i]]
  }
}
export function apply(ctx) {
  const failed = new WeakSet(), blocked = new WeakSet(), running = new WeakSet()
  ctx.on("session/event", (s,e) => {
    if (e.type !== "compaction/end") return
    if (!e.data.error) { failed.delete(s); blocked.delete(s) }
    else if (String(e.data.error).includes("summarization truncated")) failed.add(s)
  })
  ctx.on("agent/pre-step", async ({agent,signal},next) => {
    const s = agent.session
    if (!signal.aborted && !running.has(s) && !blocked.has(s)) {
      try {
        const range = prefix(s,failed.has(s))
        if (range) {
          running.add(s); blocked.add(s)
          await ctx.compaction.compactRegion(...range, agent, signal)
          failed.delete(s); blocked.add(s)
        }
      } catch (err) {
        if (signal.aborted) throw err
        blocked.add(s); ctx.logger.warn("分段压缩未成功，暂停额外尝试，交回内置压缩。")
      } finally { running.delete(s) }
    }
    return next()
  })
}
