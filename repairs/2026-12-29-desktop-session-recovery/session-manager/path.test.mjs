import assert from "node:assert/strict";
import { workspaceDirectory, requireWorkspaceDirectory } from "./workspace-path.mjs";
const legacy={path:"D:/Files/Projects"};
assert.equal(requireWorkspaceDirectory({},legacy),legacy.path);
const registry={environments:{mainDirectory(id){assert.equal(id,"env");return "D:/Files/Projects";}}};
assert.equal(requireWorkspaceDirectory(registry,{defaultEnvironmentId:"env"}),legacy.path);
assert.equal(requireWorkspaceDirectory(registry,{defaultEnvironmentId:"env",path:"D:/old"}),legacy.path);
for (const path of [undefined,null,""," ","relative/path",5,"D:/x\0y"]) {
  assert.throws(()=>requireWorkspaceDirectory({}, {path}),{code:"workspace-directory-unresolved"});
}
assert.throws(()=>requireWorkspaceDirectory({}, {defaultEnvironmentId:"env",path:"D:/old"}),{code:"workspace-directory-unresolved"});
assert.throws(()=>requireWorkspaceDirectory({environments:{mainDirectory(){return undefined}}},{defaultEnvironmentId:"env",path:"D:/old"}),{code:"workspace-directory-unresolved"});
let touched=false;
function move(registry,target){const p=requireWorkspaceDirectory(registry,target);touched=true;return p;}
assert.throws(()=>move({},{})); assert.equal(touched,false);
assert.equal(workspaceDirectory({},undefined),undefined);
console.log("PASS: v3 and legacy paths; no undefined/relative path; failed resolution never reaches write boundary");
const throwing={environments:{mainDirectory(){throw new Error("unknown environment");}}};
assert.equal(workspaceDirectory(throwing,{defaultEnvironmentId:"missing"}),undefined);
assert.throws(()=>requireWorkspaceDirectory(throwing,{defaultEnvironmentId:"missing"}),{code:"workspace-directory-unresolved"});
let sideEffects=0;
const broken={environments:{mainDirectory(){return "relative";}}};
try {requireWorkspaceDirectory(broken,{defaultEnvironmentId:"env"});sideEffects++;} catch {}
assert.equal(sideEffects,0);
assert.equal(requireWorkspaceDirectory({},{path:"\\\\server\\share\\Projects"}),"\\\\server\\share\\Projects");
