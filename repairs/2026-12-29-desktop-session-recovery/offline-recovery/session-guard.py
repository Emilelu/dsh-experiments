"""DSH v3 workspace guard: default scan only. Repair only a confirmed offline session, after closing its tabs. Requires Python 3.10+ and zstandard."""
import argparse, hashlib, io, json, os, re, sys, time
from pathlib import Path
import zstandard as z
ROOT = Path.home() / ".dsh"
INDEX = ROOT / "storages/workspace.json"
STORE = ROOT / "sessions"
NAME = "session.v4.jsonl.zstd"
def require(test, why):
    if not test: raise ValueError(why)
def sha(b): return hashlib.sha256(b).hexdigest()
def row(v): return (json.dumps(v, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
def frame(v): return z.ZstdCompressor(level=3, write_checksum=True).compress(row(v))
def workspace(index, sid):
    db = json.loads(index)
    require(db["unit"]["version"] == 3, "unsupported registry")
    require(sid not in db["global"].get("archivedSessionIds", []), "archived")
    tables = db["tables"]
    owners = [w for w in tables["workspaces"].values() for member in w.get("sessionIds", []) if member == sid]
    require(len(owners)==1, "missing or ambiguous owner")
    env = tables["environments"][owners[0]["defaultEnvironmentId"]]
    resources = env["resources"]
    require(len(resources)==1 and resources[0]["kind"]=="dir", "ambiguous environment")
    return resources[0]["path"]
def split(raw):
    dec = z.ZstdDecompressor().decompressobj()
    line = dec.decompress(raw[:65536])
    require(dec.eof and line.endswith(b"\n") and line.count(b"\n")==1, "invalid header frame")
    return json.loads(line), raw[len(raw[:65536])-len(dec.unused_data):]
def validate(body):
    n = 0; last = None; turn = None; step = None; seq = -1; total = 0
    with z.ZstdDecompressor().stream_reader(io.BytesIO(body), read_across_frames=True) as stream:
        for line in io.BufferedReader(stream):
            total += len(line)
            require(total < 1024**3 and line.endswith(b"\n"), "oversize or incomplete event")
            e = json.loads(line); n += 1; tag = e["type"]; d = e.get("data") or {}
            require(e["seq"] > seq, "event order"); seq = e["seq"]; last = e
            if tag == "turn/start": turn,step = d["turn"], None
            if tag == "step/start": step = d["step"]
            if tag == "step/end": step = None
            if tag == "turn/end": turn,step = None,None
    require(last is not None, "empty log")
    return n, last, turn, step
def recover(sid, expected=None):
    require(re.fullmatch(r"session-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",sid), "invalid id")
    p = STORE / "_no-cwd" / sid; f = p / NAME
    require(list(STORE.glob("*/"+sid)) == [p] and list(p.iterdir())==[f], "duplicate, locked or additional data")
    require(f.resolve()==f and f.is_file() and f.stat().st_size<256*1024**2, "unexpected log path or size")
    original = INDEX.read_bytes(); cwd = workspace(original,sid)
    require(Path(cwd).is_absolute() and Path(cwd).is_dir(), "missing directory")
    require(re.fullmatch(r"[a-zA-Z]:\\[a-zA-Z0-9 _\\.-]+",cwd), "manual path encoding needed")
    parent = STORE / ("--"+cwd.replace(":", "").replace(chr(92),"-").replace(" ","~0020")+"--")
    dest = parent / sid
    require(parent.is_dir() and parent.resolve()==parent and not dest.exists(), "destination unavailable")
    raw = f.read_bytes(); h, body = split(raw)
    require(h["id"]==sid and h["type"]=="session" and h["version"]==4 and not h.get("cwd") and not h.get("delegationDepth"), "not an orphan root session")
    n,last,turn,step = validate(body)
    print(json.dumps(dict(id=sid, cwd=cwd, events=n, last=last["type"], turn=turn, step=step, revision=sha(raw))))
    if not expected: return
    require(os.name=="nt" and expected==sha(raw), "not Windows or stale snapshot")
    require(turn is None or last["type"] in ("step/start","step/end"), "unresolved turn needs manual review")
    additions = []
    if turn is not None:
        if step is not None: additions.append(("step/end",dict(turn=turn,step=step)))
        additions.append(("turn/end",dict(turn=turn,reason=dict(kind="aborted",reason=dict(kind="user")))))
    suffix = b"".join(frame(dict(type=k,seq=last["seq"]+j,time=max(int(time.time()*1000),last["time"])+j,data=d)) for j,(k,d) in enumerate(additions,1))
    folder = ROOT/"backups"/("session-guard-"+time.strftime("%Y%m%d-%H%M%S")+"-"+sid[8:16])
    require(folder.parent.resolve()==folder.parent, "unexpected backup location")
    folder.mkdir(); stage = folder/"prepared"; stage.mkdir()
    (folder/"workspace.json").write_bytes(original); (folder/NAME).write_bytes(raw)
    require((folder/NAME).read_bytes()==raw and (folder/"workspace.json").read_bytes()==original, "backup verification failed")
    with (stage/NAME).open("xb") as out:
        out.write(frame(dict(h,cwd=cwd))); out.write(body); out.write(suffix); out.flush(); os.fsync(out.fileno())
    h2,body2 = split((stage/NAME).read_bytes()); nv,ev,ot,os_ = validate(body2)
    require(h2==dict(h,cwd=cwd) and body2==body+suffix and nv==n+len(additions) and ot is None and os_ is None, "verification failed")
    def unchanged(): return INDEX.read_bytes()==original and not dest.exists()
    require(unchanged() and f.read_bytes()==raw and list(p.iterdir())==[f], "changed while preparing")
    saved = folder/"source"; p.rename(saved)
    try:
        require(unchanged() and (saved/NAME).read_bytes()==raw and list(saved.iterdir())==[saved/NAME], "concurrent change")
        stage.rename(dest)
    except BaseException:
        saved.rename(p); raise
    print(json.dumps(dict(backup=str(folder),events=nv,appended=len(additions),history_identical=True,final=ev["type"],newRevision=sha((dest/NAME).read_bytes()))))
if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--id"); ap.add_argument("--repair-offline",metavar="EXPECTED_SHA256")
    a = ap.parse_args()
    if a.repair_offline and not a.id: ap.error("one explicit --id required")
    if a.id: recover(a.id,a.repair_offline)
    else:
        for entry in (STORE/"_no-cwd").glob("session-*"):
            try: recover(entry.name)
            except Exception as exc: print(entry.name, "needs review:",str(exc)[:100])
