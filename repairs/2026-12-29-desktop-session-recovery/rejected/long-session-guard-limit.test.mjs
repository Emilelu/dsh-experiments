import assert from "node:assert/strict";
import { apply } from "./long-session-guard.mjs";
const hooks={};let calls=0,continued=0;
const nodes=Array.from({length:60},(_,i)=>i+1);
const session={surface:{nodes},eventAt(seq){return seq===1?{type:"system/message"}:{type:"assistant/message",data:{usage:{totalTokens:478000,outputTokens:200},message:{source:{replayState:{response:{stopReason:"stop"}}}}}}}};
apply({on:(key,fn)=>hooks[key]=fn,compaction:{async compactRegion(){calls++;hooks["session/event"](session,{type:"compaction/end",data:{}});return {}; }},logger:{warn(){}}});
const run=()=>hooks["agent/pre-step"]({agent:{session},signal:{aborted:false}},()=>continued++);
await run();await run();assert.equal(calls,1);assert.equal(continued,2);
console.log("CONFIRMED LIMIT: successful prefix compaction is blocked from repeating; this is not a continuous multi-chunk recovery loop");
