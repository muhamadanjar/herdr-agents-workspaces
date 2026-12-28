// Sent to the repository machine, including over Herdr's remote exec transport.
// No command text or arbitrary Git options are accepted from the form.
export const transaction = String.raw`
import hashlib, json, os, re, subprocess, sys, tempfile
from pathlib import Path

request = json.loads(sys.argv[1])
op = request["op"]
a,b,c = (request["args"] + [""]*3)[:3]
env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_EDITOR="true",
           GIT_MERGE_AUTOEDIT="no", GIT_OPTIONAL_LOCKS="0", LC_ALL="C")
def require(ok, message):
    if not ok: raise ValueError(message)

def git(*args, data=None, optional=False, cwd=None):
    p = subprocess.run(["git","--literal-pathspecs","-c","color.ui=false",*args],
        cwd=cwd,env=env,input=data or b"",stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    if p.returncode and not optional:
        raise ValueError((p.stderr+p.stdout).decode(errors="replace")[:5000] or "Git failed")
    return p.stdout

def oid(ref):
    require(ref and not ref.startswith("-"), "Choose a revision")
    return git("rev-parse","--verify","--end-of-options",ref+"^{commit}").decode().strip()

def snapshot():
    root = Path(git("rev-parse","--show-toplevel").decode().rstrip("\n"))
    require(root.samefile("."), "Working tree changed")
    directory = Path(git("rev-parse","--absolute-git-dir").decode().rstrip("\n"))
    h = hashlib.sha256()
    def add(value):
        h.update(len(value).to_bytes(8,"big"))
        h.update(value)
    for path in (root,directory):
        add(str((path,path.stat().st_dev,path.stat().st_ino)).encode())
    for args in [("show-ref","--head"),("symbolic-ref","-q","HEAD"),
                 ("stash","list","--format=%H"),("config","--list","-z"),
                 ("worktree","list","--porcelain","-z"),("ls-files","-s","-z"),
                 ("status","--porcelain","-z","-uall")]:
        add(git(*args,optional=args[0] in ("show-ref","symbolic-ref")))
    for name in ("MERGE_HEAD","REBASE_HEAD","CHERRY_PICK_HEAD","REVERT_HEAD","MERGE_MSG",
                 "rebase-merge","rebase-apply","sequencer"):
        p = directory/name
        for item in sorted(p.rglob("*")) if p.is_dir() else [p]:
            if item.is_file():
                add(str(item).encode())
                add(item.read_bytes())
    for raw in git("ls-files","-z","-m","-o","--exclude-standard").split(b"\0"):
        if not raw: continue
        add(raw)
        p = Path(os.fsdecode(raw))
        if p.is_symlink(): add(os.fsencode(os.readlink(p)))
        elif p.is_file():
            with p.open("rb") as f:
                for block in iter(lambda:f.read(1048576),b""): add(block)
    return h

def patch():
    reverse = op != "Stage selection"
    args = ["diff","--no-color","--no-ext-diff","--no-textconv","--no-renames","-U3"]
    if reverse: args.append("-R")
    if op == "Unstage selection": args.append("--cached")
    lines = git(*args,"--",a).split(b"\n")
    require(lines[0].startswith(b"diff --git ")
            and any(x.startswith(b"--- ") for x in lines), "Choose a modified text file")
    starts = [i for i,x in enumerate(lines) if x.startswith(b"@@ ")]
    require(starts and not any(x.startswith((b"new file ",b"deleted file ",b"old mode ",b"new mode ",b"\\ ")) for x in lines),
            "Use whole-file actions for mode, creation, deletion or missing newline changes")
    view = []
    selected = None
    for n,start in enumerate(starts,1):
        body = lines[start+1:starts[n] if n<len(starts) else -1]
        view.append("Hunk "+str(n))
        count = 0
        out = []
        for x in body:
            changed = x[:1] in (b"+",b"-")
            if changed: count += 1
            view.append((str(count) if changed else " ")+" "+x.decode(errors="replace"))
            if not changed or not c or str(count)==c: out.append(x)
            elif x.startswith(b"-"): out.append(b" "+x[1:])
        if str(n)==b:
            require(not c or 1<=int(c)<=count and str(int(c))==c,"Invalid line")
            old = int(re.match(rb"@@ -(\d+)",lines[start])[1])
            before = sum(x[:1]!=b"+" for x in out)
            after = sum(x[:1]!=b"-" for x in out)
            header = ("@@ -%d,%d +%d,%d @@"%(old,before,old,after)).encode()
            selected = b"\n".join(lines[:starts[0]]+[header]+out)+b"\n"
    if not b: return None,"\n".join(view)
    require(selected,"Invalid hunk")
    return selected,selected.decode(errors="replace")

def main():
    head = git("rev-parse","--verify","HEAD",optional=True).decode().strip()
    branch = git("symbolic-ref","-q","HEAD",optional=True).decode().strip()
    require(head == (request["head"] or "") and branch == (("refs/heads/"+request["branch"]) if request["branch"] else ""),
            "HEAD changed. Return to Git and refresh.")
    state = snapshot()
    preview = ""
    data = None
    todo = None
    if op in ("Stage selection","Unstage selection","Discard selection","Restore file","Take ours","Take theirs","Mark resolved","Stash file","File history"):
        require(a and ".." not in Path(a).parts and not Path(a).is_absolute() and Path(a).as_posix()==a and a!=".","Enter one repository-relative file")
        files = git("ls-files","-z","--cached","--others","--exclude-standard","--",a).split(b"\0")
        require(os.fsencode(a) in files and not Path(a).is_dir(),"Select a file, not a directory")
    if op.endswith(" selection"):
        data,preview = patch()
        if not data: return {"text":preview}
        cmd = ["apply","--whitespace=nowarn",*([] if op=="Discard selection" else ["--cached"])]
        git(*cmd,"--check",data=data)
    elif op in ("Take ours","Take theirs","Mark resolved"):
        require(git("ls-files","-u","--",a),"File is no longer conflicted")
        cmd = ["add","--",a] if op=="Mark resolved" else ["checkout","--"+op.split()[1],"--",a]
        preview = git("diff","--no-ext-diff","--",a).decode(errors="replace")
    elif op=="Restore file":
        cmd = ["restore","--source="+oid(b),"--worktree","--",a]
    elif op.startswith("Stash "):
        flags = {"Stash tracked":[],"Stash staged":["--staged"],"Stash keep index":["--keep-index","-u"],
                 "Stash file":["-u"],"Stash untracked too":["-u"]}[op]
        cmd = ["stash","push",*flags,"-m",b or "Herdr",*(["--",a] if op=="Stash file" else [])]
    elif op.startswith("Reset "):
        mode = op.split()[1]
        require(mode in ("soft","mixed","hard","keep","merge"),"Invalid reset")
        cmd = ["reset","--"+mode,oid(a)]
        preview = git("status","--short","-uall").decode(errors="replace")
    elif op in ("Merge","Fast forward","Rebase","Cherry-pick","Revert","Fixup commit"):
        target = oid(a)
        cmd = {"Merge":["merge","--no-edit","--no-overwrite-ignore",target],
               "Fast forward":["merge","--ff-only","--no-overwrite-ignore",target],
               "Rebase":["rebase","--no-autostash",target],
               "Cherry-pick":["cherry-pick",target],"Revert":["revert","--no-edit",target],
               "Fixup commit":["commit","--fixup="+target]}[op]
    elif op in ("Continue","Abort","Skip"):
        directory = Path(git("rev-parse","--absolute-git-dir").decode().strip())
        operation = next((v for k,v in [("rebase-merge","rebase"),("rebase-apply","rebase"),
            ("MERGE_HEAD","merge"),("CHERRY_PICK_HEAD","cherry-pick"),("REVERT_HEAD","revert")] if (directory/k).exists()),None)
        require(operation and not (operation=="merge" and op=="Skip"),"No matching operation in progress")
        cmd = [operation,"--"+op.lower()]
        preview = git("status","--short").decode(errors="replace")
    elif op=="Interactive rebase":
        base = oid(a)
        git("merge-base","--is-ancestor",base,"HEAD")
        require(not git("rev-list","--merges",base+"..HEAD"),"Select a linear range")
        commits = git("rev-list","--reverse",base+"..HEAD").decode().split()
        preview = "\n".join(str(i+1)+" "+git("show","-s","--format=%h %s",sha).decode().strip() for i,sha in enumerate(commits))
        if not b: return {"text":preview or "No commits after base"}
        todo = []
        seen = set()
        for token in b.split():
            m = re.fullmatch("([pedsfr])([1-9][0-9]*)",token)
            require(m,"Use p1 f2 e3 etc.")
            index = int(m[2])-1
            require(index<len(commits) and index not in seen,"Duplicate or invalid commit")
            seen.add(index)
            action = dict(p="pick",e="edit",d="drop",s="squash",f="fixup",r="reword")[m[1]]
            if action=="reword": require(c.strip() and b.count("r")==1,"Supply one new message")
            todo.append(action+" "+commits[index])
        require(len(seen)==len(commits),"List every commit exactly once")
        preview += "\n"+"\n".join(todo)
        cmd = ["rebase","-i","--no-autostash","--no-update-refs","--no-autosquash",base]
    elif op=="Amend":
        require(a.strip(),"Enter a message")
        cmd = ["commit","--amend","-m",a]
    elif op in ("Rename branch","Set upstream"):
        oid("refs/heads/"+a)
        git("check-ref-format","refs/heads/"+b)
        cmd = ["branch","-m","--",a,b] if op=="Rename branch" else ["branch","--set-upstream-to="+b,"--",a]
    elif op=="Annotated tag":
        cmd = ["tag","-a","-m",c,"--",a,oid(b)]
    elif op in ("Add remote","Rename remote","Remove remote","Set remote URL","Fetch remote","Force push","Pull ff","Pull rebase","Pull merge"):
        require(re.fullmatch("[a-zA-Z0-9_][a-zA-Z0-9_.-]*",a),"Invalid remote")
        if op!="Add remote": git("remote","get-url",a)
        if op in ("Add remote","Set remote URL"):
            require(re.match(r"^(https://|ssh://|/|[\w.-]+@[\w.-]+:)",b) and not re.search(r"[\s\x00-\x1f]",b),"Use HTTPS, SSH or an absolute path")
            cmd = ["remote","add" if op=="Add remote" else "set-url",a,b]
        elif op=="Rename remote":
            require(re.fullmatch("[a-zA-Z0-9_][a-zA-Z0-9_.-]*",b),"Invalid remote")
            cmd = ["remote","rename",a,b]
        elif op=="Remove remote": cmd = ["remote","remove",a]
        elif op=="Fetch remote": cmd = ["fetch",a]
        else:
            dest = "refs/heads/"+b
            git("check-ref-format",dest)
            if op=="Force push":
                expected = oid("refs/remotes/"+a+"/"+b)
                require(branch and len(git("remote","get-url","--push","--all",a).splitlines())==1,"Choose one destination and a local branch")
                cmd = ["push","--force-with-lease="+dest+":"+expected,a,head+":"+dest]
                preview = git("log","--oneline",head+".."+expected).decode(errors="replace")
            else: cmd = ["pull","--no-autostash","--no-edit",{"Pull ff":"--ff-only","Pull merge":"--no-rebase","Pull rebase":"--rebase"}[op],a,dest]
    elif op.endswith(" worktree"):
        require(Path(a).is_absolute() and str(Path(a).resolve())==a,"Use an absolute canonical path")
        if op=="Add worktree":
            require(not Path(a).exists(),"Choose a new folder")
            cmd = ["worktree","add","--detach",a,oid(b)]
        else:
            require("worktree "+a in git("worktree","list","--porcelain","-z").decode().split("\0") and Path(a)!=Path.cwd(),"Choose another registered tree")
            if op=="Remove worktree":
                require(not git("status","--porcelain","--ignored","-uall",cwd=a),"Tree contains changes or ignored files")
            cmd = ["worktree",op.split()[0].lower(),a]
    else:
        reads = {"Worktrees":["worktree","list"],"Reflog":["reflog","-40"],"Conflicts":["diff","--name-only","--diff-filter=U"],
                 "File history":["log","-40","--oneline","--follow","--",a],"Remotes":["remote"],"Status":["status"]}
        if op=="Compare": reads[op]=["diff","--no-ext-diff","--stat",oid(a),oid(b)]
        return {"text":git(*reads[op]).decode(errors="replace") or "No entries"}
    summary = json.dumps(cmd,ensure_ascii=False)+"\n"+preview
    state.update(json.dumps([op,a,b,c,head,branch,summary]).encode())
    token = state.hexdigest()
    if "token" not in request: return {"token":token,"text":summary}
    require(request["token"]==token,"Repository changed. Review a fresh preview.")
    with tempfile.TemporaryDirectory() as temp:
        if todo:
            editor = Path(temp)/"sequence"
            editor.write_text("#!/usr/bin/env python3\nimport sys\nopen(sys.argv[1],'w').write("+repr("\n".join(todo)+"\n")+")\n")
            editor.chmod(0o700)
            env["GIT_SEQUENCE_EDITOR"]=str(editor)
            if "r" in b:
                message = Path(temp)/"message"
                message.write_text("#!/usr/bin/env python3\nimport sys\np=sys.argv[1]\nif not open(p).read().startswith('# This is a combination'):\n open(p,'w').write("+repr(c+"\n")+")\n")
                message.chmod(0o700)
                env["GIT_EDITOR"]=str(message)
        result = git(*cmd,data=data)
    return {"text":"Completed "+op+"\n"+result.decode(errors="replace")+git("status","-sb").decode(errors="replace")}

try:
    result = main()
    if len(result["text"])>12000:
        require("token" not in result,"Preview too large. Narrow the selection.")
        result["text"]=result["text"][:12000]+"\n… output truncated"
    print(json.dumps(result))
except Exception as error:
    print(json.dumps({"error":str(error) or "Git operation failed"}))
`;
