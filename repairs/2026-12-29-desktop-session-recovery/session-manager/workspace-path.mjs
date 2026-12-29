import { win32, posix } from "node:path";

export function workspaceDirectory(registry, workspace) {
  if (!workspace || typeof workspace !== "object") return undefined;
  const envId = workspace.defaultEnvironmentId;
  let path;
  if (typeof envId === "string" && envId.length > 0) {
    const envs = registry?.environments;
    if (typeof envs?.mainDirectory !== "function") return undefined;
    // A v3 environment is authoritative: never fall back to a stale legacy path.
    try { path = envs.mainDirectory(envId); } catch { return undefined; }
  } else {
    path = workspace.path;
  }
  if (typeof path !== "string" || path.trim().length === 0 || path.includes("\0")) return undefined;
  if (!win32.isAbsolute(path) && !posix.isAbsolute(path)) return undefined;
  return path;
}

export function requireWorkspaceDirectory(registry, workspace) {
  const path = workspaceDirectory(registry, workspace);
  if (path === undefined) {
    const error = new Error("Cannot move session: target workspace has no resolvable absolute directory");
    error.code = "workspace-directory-unresolved";
    throw error;
  }
  return path;
}
