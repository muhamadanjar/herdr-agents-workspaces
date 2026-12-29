// Sent to the repository machine, including over Herdr's remote exec transport.
// No command text or arbitrary Git options are accepted from the form.
export const transaction = String.raw`
import difflib, unicodedata, hashlib, json, os, re, stat, subprocess, sys, tempfile
from pathlib import Path

request = json.loads(sys.argv[1])
op = request["op"]
a,b,c = (request["args"] + [""]*3)[:3]
env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_EDITOR="true",
           GIT_MERGE_AUTOEDIT="no", GIT_OPTIONAL_LOCKS="0", LC_ALL="C")
def require(ok, message):
    if not ok: raise ValueError(message)

def git(*args, data=None, optional=False, cwd=None):
    # Stash internally uses :/ for cleanup. Give it a single literal pathspec instead.
    flags = [] if args[0]=="stash" else ["--literal-pathspecs"]
    p = subprocess.run(["git",*flags,"-c","color.ui=false",*args],
        cwd=cwd,env=env,input=data or b"",stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    if p.returncode and not optional:
        raise ValueError((p.stderr+p.stdout).decode(errors="replace")[:5000] or "Git failed")
    if args[0]=="ls-files" and p.stderr: raise ValueError(p.stderr.decode(errors="replace"))
    return p.stdout

def oid(ref):
    require(ref and not ref.startswith("-"), "Choose a revision")
    return git("rev-parse","--verify","--end-of-options",ref+"^{commit}").decode().strip()

# These commands can check out intermediate trees or run destructive cleanup.
# Collect the trees and replay ranges below before allowing local obstructions.
tree_writes = {
    "Rebase","Rebase onto","Interactive rebase","Amend old commit","Cherry-pick","Revert","Merge","Fast forward",
    "Flow start","Flow integrate","Pull ff","Pull merge","Pull rebase",
    "Continue","Abort","Skip","Start bisect","Mark good","Mark bad","Skip revision","End bisect",
    "Apply stash with index","Branch from stash","Stash tracked","Stash staged",
    "Stash keep index","Stash file","Stash untracked too",
}
resets = {"Undo","Redo","Reset hard","Reset keep","Reset merge"}
file_writes = {"Restore file","Discard selection","Take ours","Take theirs","Resolve block","Ignore rule"}

def check_hidden(add,cwd=".",only=None):
    # Lowercase tags mean assume-unchanged, S/s means skip-worktree.
    entries = git("ls-files","-v","--stage","-z",cwd=cwd)
    add(entries)
    for entry in filter(None,entries.split(b"\0")):
        if not (entry[:1].islower() or entry[:1]==b"S"): continue
        fields,raw = entry.split(b"\t",1)
        if only is not None and raw!=os.fsencode(only): continue
        tag,mode,blob,stage = fields.split()
        path = Path(cwd)/os.fsdecode(raw)
        message = "Cannot verify hidden working file or it has changed: "+str(path)
        # Compare raw bytes, without clean filters or Git's stat cache.
        bits = path.lstat().st_mode
        require(stage==b"0" and stat.S_ISREG(bits) and
                mode==(b"100755" if bits & stat.S_IXUSR else b"100644"),message)
        require(git("hash-object","--no-filters","--",raw,cwd=cwd).strip()==blob,message)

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
    if op in tree_writes or op in resets or op in file_writes:
        only = (".gitignore" if op=="Ignore rule" else a) if op in file_writes else None
        check_hidden(add,only=only)
        ignored = git("ls-files","--others","--ignored","--exclude-standard","-z")
        add(ignored)
        if only:
            name = os.fsencode(only)
            for raw in filter(None,ignored.split(b"\0")):
                require(not name.startswith(raw.rstrip(b"/")+b"/") and raw!=name,
                        "Ignored file obstructs this operation")
    for args in [("show-ref","--head"),("symbolic-ref","-q","HEAD"),
                 ("stash","list","--format=%H"),("config","--list","-z"),
                 ("worktree","list","--porcelain","-z"),("ls-files","-s","-z"),
                 ("status","--porcelain","-z","-uall")]:
        add(git(*args,optional=args[0] in ("show-ref","symbolic-ref")))
    for name in ("BISECT_LOG","BISECT_START","ORIG_HEAD","MERGE_HEAD","REBASE_HEAD","CHERRY_PICK_HEAD","REVERT_HEAD","MERGE_MSG",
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

def recovery_trees(directory):
    # Restrict recovery with ignored files to plans whose remaining checkouts
    # are explicit. Never interpret a todo line as a command.
    result = []
    for name in ("ORIG_HEAD","MERGE_AUTOSTASH","sequencer/head","sequencer/abort-safety",
                 "rebase-merge/orig-head","rebase-merge/onto","rebase-merge/autostash"):
        path = directory/name
        if path.is_file() and path.read_bytes().strip():
            result.append(oid(path.read_text().strip()))
    require(not (directory/"rebase-apply").exists(),"Cannot verify paths for an apply-based rebase with ignored files")
    for name in ("rebase-merge/git-rebase-todo","sequencer/todo"):
        path = directory/name
        if op=="Abort" or not path.is_file(): continue
        for line in path.read_bytes().splitlines():
            if not line.strip() or line.startswith(b"#"): continue
            words = line.split()
            if words[0] in (b"break",b"noop",b"label"): continue
            require(len(words)>1 and words[0] in (b"pick",b"edit",b"reword",b"drop",b"squash",b"fixup",b"revert")
                    and re.fullmatch(b"[a-f0-9]+",words[1]),"Cannot verify remaining plan with ignored files")
            sha = oid(words[1].decode())
            result.append(sha)
            if words[0]==b"revert": result.append(oid(sha+"^"))
    return result

def check_checkout(h,head,directory,trees,ranges,reset):
    # Without exclusion rules, --others includes ignored files, symlinks and
    # opaque nested repositories. Hash names, never read ignored secrets.
    others = git("ls-files","--others","-z")
    h.update(others)
    if not others: return
    trees,ranges = list(trees),list(ranges)
    ignored = git("ls-files","--others","--ignored","--exclude-standard","-z")
    if op.startswith("Pull "):
        require(not ignored,"Fetch first and integrate the inspected remote tip when ignored files exist")
        return
    if op in ("Continue","Abort","Skip"):
        if not ignored: return
        trees.extend(recovery_trees(directory))
    if op in ("Mark good","Mark bad","Skip revision","End bisect"):
        trees.append(oid((directory/"BISECT_START").read_text().strip()))
        for ref in git("for-each-ref","--format=%(objectname)","refs/bisect").decode().split():
            trees.append(ref)
            ranges.append(head+"..."+ref)
    if not reset:
        trees.append(head)
        # A directory rename may synthesize paths absent from either tree.
        require(not ignored or git("config","--get","merge.directoryRenames",optional=True).strip().lower()
                not in (b"true",b"on",b"yes",b"1"),"Cannot verify automatic directory renames with ignored files")
    def key(raw):
        return unicodedata.normalize("NFC",os.fsdecode(raw.rstrip(b"/"))).casefold()
    def parents(name):
        while "/" in name:
            name = name.rsplit("/",1)[0]
            yield name
    local = {key(raw) for raw in others.split(b"\0") if raw}
    folders = {parent for name in local for parent in parents(name)}
    def check(raw_paths):
        for raw in raw_paths.split(b"\0"):
            if not raw: continue
            name = key(raw)
            if name in local or name in folders or any(p in local for p in parents(name)):
                raise ValueError("Untracked files obstruct this reset" if reset else
                                 "Untracked or ignored files obstruct this operation: "+repr(os.fsdecode(raw)))
    if not reset: check(git("ls-files","-z","--cached"))
    for tree in set(trees):
        check(git("ls-tree","-r","--name-only","-z",tree))
    # A replay can add a path and remove it before the final tip.
    for span in ranges:
        check(git("log","--format=","--name-only","-z","--no-renames","--root","-m",span,"--"))

def patch():
    reverse = op in ("Discard selection","Unstage selection")
    args = ["diff","--no-color","--no-ext-diff","--no-textconv","--no-renames","--src-prefix=a/","--dst-prefix=b/","-U3"]
    if reverse: args.append("-R")
    if op == "Unstage selection": args.append("--cached")
    lines = git(*args,"--",a).split(b"\n")
    require(lines[0].startswith(b"diff --git ")
            and any(x.startswith(b"--- ") for x in lines), "Choose a modified text file")
    starts = [i for i,x in enumerate(lines) if x.startswith(b"@@ ")]
    require(starts and not any(x.startswith((b"new file ",b"deleted file ",b"old mode ",b"new mode ",b"\\ ")) for x in lines),
            "Use whole-file actions for mode, creation, deletion or missing newline changes")
    hunks = b.split(",") if b else []
    require(len(set(hunks))==len(hunks) and all(x in map(str,range(1,len(starts)+1)) for x in hunks),"Invalid hunk list")
    ranges = c.split(";") if c else [""]*len(hunks)
    require(len(ranges)==len(hunks),"Separate line groups with semicolons")
    choices = {}
    for number,group in zip(hunks,ranges):
        chosen = choices[int(number)] = set()
        if not group: continue
        for part in group.split(","):
            match = re.fullmatch(r"([1-9][0-9]*)(?:-([1-9][0-9]*))?",part.strip())
            require(match,"Use line numbers like 1,3-5")
            first,last = int(match[1]),int(match[2] or match[1])
            require(first<=last<=len(lines),"Invalid line range")
            chosen.update(range(first,last+1))
    view = []
    selected = []
    delta = 0
    for n,start in enumerate(starts,1):
        body = lines[start+1:starts[n] if n<len(starts) else -1]
        view.append("Hunk "+str(n))
        chosen = choices.get(n)
        count = 0
        out = []
        for x in body:
            changed = x[:1] in (b"+",b"-")
            if changed: count += 1
            view.append((str(count) if changed else " ")+" "+x.decode(errors="replace"))
            if not changed or not chosen or count in chosen: out.append(x)
            elif x.startswith(b"-"): out.append(b" "+x[1:])
        if n in choices:
            require(not chosen or max(chosen)<=count,"Invalid line")
            old = int(re.match(rb"@@ -(\d+)",lines[start])[1])
            before = sum(x[:1]!=b"+" for x in out)
            after = sum(x[:1]!=b"-" for x in out)
            header = ("@@ -%d,%d +%d,%d @@"%(old,before,old+delta,after)).encode()
            selected.extend([header]+out)
            delta += after-before
    if not b: return None,"\n".join(view)
    require(selected,"Invalid hunk")
    selected = b"\n".join(lines[:starts[0]]+selected)+b"\n"
    return selected,selected.decode(errors="replace")

def replace(path,original,data):
    lock = path.with_name(path.name+".lock")
    with lock.open("xb") as f:
        try:
            os.fchmod(f.fileno(),path.stat().st_mode & 0o777)
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
            require(not path.is_symlink() and path.read_bytes()==original,"File changed")
            os.replace(lock,path)
        finally:
            if lock.exists() and os.path.samefile(lock,f.fileno()): lock.unlink()

def branch_log(branch):
    common = Path(git("rev-parse","--git-common-dir").decode().rstrip("\n")).resolve()
    path = common/"logs"/branch
    require(path.resolve()==path and path.is_file(),"Requires a files-backed branch reflog")
    return path.read_bytes()

def history_move(branch,head):
    require(branch.startswith("refs/heads/") and not git("status","--porcelain","-uall","--ignore-submodules=none"),
            "Requires a clean local branch")
    require(not a or re.fullmatch("[1-9][0-9]{0,2}",a),"Choose 1 to 999 steps")
    count = int(a or 1)
    past,future = [],[]
    tip = None
    log = branch_log(branch)
    for row in log.split(b"\n"):
        if not row: continue
        header,_,message = row.partition(b"\t")
        old,new = [x.decode() for x in header.split()[:2]]
        if old!=tip:
            # A pruned or discontinuous log is a boundary, never a guess.
            past.clear()
            future.clear()
        marker = re.fullmatch(rb"Herdr (undo|redo)(?: ([1-9][0-9]{0,2}))?: updating HEAD",message)
        if marker:
            source,dest = (past,future) if marker[1]==b"undo" else (future,past)
            n = int(marker[2] or 1)
            if len(source)>=n and source[-n]==new:
                for _ in range(n):
                    dest.append(tip)
                    tip = source.pop()
            else:
                past.clear()
                future.clear()
        elif old!=new:
            if old==tip: past.append(old)
            future.clear()
        tip = new
    require(tip==head,"Branch reflog does not match HEAD")
    stack = past if op=="Undo" else future
    require(len(stack)>=count,"Only "+str(len(stack))+" reliable "+op.lower()+" steps available")
    steps = stack[-count:][::-1]
    target = oid(steps[-1])
    require(target!=head,"These steps return to the current tip")
    view = "From "+head+"\n"+git("show","-s","--format=%H %s",*steps).decode(errors="replace")
    view += git("diff","--stat",head,target).decode(errors="replace")
    env["GIT_REFLOG_ACTION"]="Herdr "+op.lower()+" "+str(count)
    return target,view,log

def main():
    head = git("rev-parse","--verify","HEAD",optional=True).decode().strip()
    branch = git("symbolic-ref","-q","HEAD",optional=True).decode().strip()
    require(head == (request["head"] or "") and branch == (("refs/heads/"+request["branch"]) if request["branch"] else ""),
            "HEAD changed. Return to Git and refresh.")
    state = snapshot()
    directory = Path(git("rev-parse","--absolute-git-dir").decode().rstrip("\n"))
    active = any((directory/k).exists() for k in ("MERGE_HEAD","rebase-merge","rebase-apply","CHERRY_PICK_HEAD","REVERT_HEAD","sequencer"))
    if active:
        require(op in ("Status","Worktrees","File history","Reflog","Compare","Conflicts","Resolve block","Take ours","Take theirs","Mark resolved","Abort","Continue","Skip","Stage selection","Amend"),"Finish or abort the current operation first")
    bisecting = (directory/"BISECT_LOG").exists()
    if bisecting:
        require(op in ("Status","File history","Reflog","Compare","Bisect log","Mark good","Mark bad","Skip revision","End bisect"), "End the current bisect first")
    trees,ranges = [],[]
    preview = ""
    data = None
    todo = None
    external = False
    write_path = None
    rename = False
    export = op=="Export patch"
    if op in ("Export patch","External diff","Resolve block","Stage selection","Unstage selection","Discard selection","Restore file","Take ours","Take theirs","Mark resolved","Stash file","File history"):
        require(a and ".." not in Path(a).parts and not Path(a).is_absolute() and Path(a).as_posix()==a and a!=".","Enter one repository-relative file")
        files = git("ls-files","-z","--cached","--others","--exclude-standard","--",a).split(b"\0")
        require(os.fsencode(a) in files and not Path(a).is_dir(),"Select a file, not a directory")
    if export or op.endswith(" selection"):
        require(not git("ls-files","-u","--",a),"Resolve the conflict first")
        data,preview = patch()
        if not data: return {"text":preview}
        cmd = ["apply","--whitespace=nowarn",*([] if op=="Discard selection" else ["--cached"])]
        if export:
            write_path = Path(request["args"][3])
            require(write_path.is_absolute() and write_path.suffix==".patch" and not os.path.lexists(write_path),"Choose a new absolute .patch file")
            cmd = ["export",str(write_path)]
        else: git(*cmd,"--check",data=data)
    elif op=="External diff":
        require(b in ("meld","kdiff3","opendiff","kompare","diffuse","tkdiff","bc","winmerge"),"Choose a supported graphical tool")
        cmd = ["difftool","--no-prompt","--trust-exit-code","--tool="+b,"--",a]
    elif op=="Ignore rule":
        require(a.strip() and not re.search(r"[\r\n]",a),"One rule per edit")
        write_path = Path(".gitignore")
        require(not write_path.is_symlink(),"Refusing a linked ignore file")
        existed = write_path.exists()
        original = write_path.read_bytes() if existed else b""
        rows = original.splitlines(keepends=True)
        if b=="remove":
            matches = [x for x in rows if x.rstrip(b"\r\n")==a.encode()]
            require(len(matches)==1,"Expected exactly one matching rule")
            rows.remove(matches[0])
            data = b"".join(rows)
        else:
            require(b=="add","Choose add or remove")
            data = original+(b"\n" if original and not original.endswith(b"\n") else b"")+a.encode()+b"\n"
        preview = ("Existing file" if existed else "New file")+"\n"+original.decode()
        cmd = [b,".gitignore",a]
    elif op=="Co-author":
        require(re.fullmatch(r"[^<>\r\n]+ <[^<> ]+@[^<> ]+>",a),"Enter Name <email>")
        require(not git("diff","--cached","--name-only"),"Unstage changes first")
        cmd = ["commit","--amend","--no-edit","--trailer","Co-authored-by: "+a]
    elif op in ("Undo","Redo"):
        target,preview,history = history_move(branch,head)
        trees.append(target)
        cmd = ["reset","--keep",target]
    elif op=="Rename stash":
        require(a.isdecimal() and b.strip() and not re.search(r"[\x00-\x1f]",b),"Enter stash number and one line of text")
        common = Path(git("rev-parse","--git-common-dir").decode().strip())
        log = common/"logs/refs/stash"
        require(log.is_file() and log.resolve()==common.resolve()/"logs/refs/stash" and not log.is_symlink(),"Requires a files-backed stash reflog")
        original = log.read_bytes()
        rows = original.splitlines(keepends=True)
        sha = oid("stash@{"+a+"}")
        index = -1-int(a)
        old = rows[index]
        require(old.split()[1].decode()==sha and b"\t" in old,"Stash list changed")
        preview = old.decode()+hashlib.sha256(original).hexdigest()
        rows[index] = old.split(b"\t",1)[0]+b"\t"+b.encode()+b"\n"
        data = b"".join(rows)
        rename = True
        cmd = ["rename","stash@{"+a+"}",b]
    elif op=="Submodules":
        return {"text":git("submodule","status","--recursive").decode() or "No submodules"}
    elif op.endswith(" submodule"):
        require(a and not Path(a).is_absolute() and ".." not in Path(a).parts and Path(a).as_posix()==a and a!=".","Invalid module path")
        require(not a.startswith("-") and not any(x in a for x in ("*", "?", "[", ":")), "Use a plain module path")
        if op=="Add submodule":
            require(b.startswith("https://") and not os.path.lexists(a),"Choose an HTTPS URL and unused path")
            cmd = ["submodule","add","--",b,a]
        else:
            entry = git("ls-files","-s","-z","--",a)
            require(entry.startswith(b"160000 ") and entry.partition(b"\t")[2]==os.fsencode(a)+b"\0" and Path(a).resolve()==Path.cwd()/a,"Choose a registered gitlink")
            preview = git("submodule","status","--",a).decode()
            if preview.startswith("-"):
                require(not Path(a).exists() or not any(Path(a).iterdir()),"Module folder contains local files")
            else:
                require(not git("status","--porcelain","--ignored",cwd=a),"Preserve module changes first")
            action = {"Initialize":["update","--init","--checkout"],"Update":["update","--checkout"],"Sync":["sync"],"Deactivate":["deinit"]}[op.split()[0]]
            cmd = ["submodule",*action,"--",a]
    elif op.startswith("Flow "):
        require(a in ("feature","release","hotfix") and b and not git("status","--porcelain"),"Choose feature, release or hotfix and a clean tree")
        name = a+"/"+b
        git("check-ref-format","--branch",name)
        base = c or ("main" if a=="hotfix" else "develop")
        tip = oid("refs/heads/"+base)
        trees.append(tip if op=="Flow start" else oid("refs/heads/"+name))
        if op=="Flow start": cmd = ["switch","--no-overwrite-ignore","-c",name,tip]
        else:
            require(branch=="refs/heads/"+base,"Switch to "+base+" before integrating")
            cmd = ["merge","--no-ff","--no-edit","--no-overwrite-ignore",trees[-1]]
            preview = "Keep "+name+" until all targets are merged and tagged."
    elif op=="Create PR":
        require(branch and a and b.strip(),"Select a branch, base and title")
        name = branch[len("refs/heads/"):]
        git("check-ref-format","refs/heads/"+a)
        url = git("remote","get-url","origin").decode().strip()
        match = re.fullmatch(r"(?:https://|git@)(github.com|gitlab.com)[:/]([\w./-]+)",url)
        require(match and name!=a and not name.startswith("-") and not a.startswith("-"),"Use a GitHub or GitLab origin and a different base")
        repo = match[2].removesuffix(".git")
        require(re.fullmatch(r"[\w.-]+(?:/[\w.-]+)+",repo) and ".." not in repo,"Invalid forge project")
        refs = git("ls-remote","--heads","origin",branch,"refs/heads/"+a).decode().splitlines()
        require(len(refs)==2 and head+"\t"+branch in refs,"Push the current tip and verify the base first")
        preview = "\n".join(refs)
        external = True
        if match[1]=="github.com":
            cmd = ["gh","pr","create","--repo","github.com/"+repo,"--head",name,"--base",a,"--title",b,"--body",c]
        else:
            cmd = ["glab","mr","create","--repo","gitlab.com/"+repo,"--source-branch",name,"--target-branch",a,"--title",b,"--description",c,"--yes"]
    elif op=="Resolve block":
        require(git("ls-files","-u","--",a),"File is no longer conflicted")
        require(not Path(a).is_symlink() and not re.search(r"[\r\n\t]",a),"Use Editor for this file")
        source = Path(a).read_text(encoding="utf8")
        require(source.encode()==Path(a).read_bytes() and source.endswith("\n"),"Use Editor for mixed or missing line endings")
        blocks = list(re.finditer(r"^<<<<<<< [^\n]*\n(.*?)^=======\n(.*?)^>>>>>>> [^\n]*\n",source,re.M|re.S))
        require(blocks and len(blocks)*3==len(re.findall(r"^(?:<<<<<<<|=======|>>>>>>>|[|]{7})",source,re.M)),"Use Editor for nested or diff3 conflicts")
        if not b: return {"text":"\n".join("Block "+str(i+1)+"\n"+x[0] for i,x in enumerate(blocks))}
        require(b.isdecimal() and 0<int(b)<=len(blocks) and c in ("ours","theirs","both"),"Choose a block and ours, theirs or both")
        x = blocks[int(b)-1]
        resolved = source[:x.start()]+{"ours":x[1],"theirs":x[2],"both":x[1]+x[2]}[c]+source[x.end():]
        preview = "".join(difflib.unified_diff(source.splitlines(True),resolved.splitlines(True),"a/"+a+"\t","b/"+a+"\t"))
        data = preview.encode()
        cmd = ["apply","--whitespace=nowarn"]
        git(*cmd,"--check",data=data)
    elif op in ("Take ours","Take theirs","Mark resolved"):
        require(git("ls-files","-u","--",a),"File is no longer conflicted")
        cmd = ["add","--",a] if op=="Mark resolved" else ["checkout","--"+op.split()[1],"--",a]
        preview = git("diff","--no-ext-diff","--",a).decode(errors="replace")
    elif op=="Restore file":
        cmd = ["restore","--source="+oid(b),"--worktree","--",a]
    elif op in ("Apply stash with index","Branch from stash"):
        require(a.isdecimal(),"Enter a stash number")
        sha = oid("stash@{"+a+"}")
        trees.extend(git("rev-list","--parents","-1",sha).decode().split())
        if op=="Branch from stash":
            git("check-ref-format","--branch",b)
            require(not git("status","--porcelain"),"Stash or commit local changes first")
            cmd = ["stash","branch",b,sha]
        else: cmd = ["stash","apply","--index",sha]
    elif op.startswith("Stash "):
        trees.append(head)
        deleted = git("diff","--cached","--no-renames","--diff-filter=D","--name-only","-z").split(b"\0")
        for raw in filter(None,deleted):
            require(not os.path.lexists(raw),"A staged deletion has a replacement. Preserve it before stashing.")
        flags = {"Stash tracked":[],"Stash staged":["--staged"],"Stash keep index":["--keep-index","-u"],
                 "Stash file":["-u"],"Stash untracked too":["-u"]}[op]
        cmd = ["stash","push",*flags,"-m",b or "Herdr",*(["--",":(top,literal)"+a] if op=="Stash file" else [])]
    elif op in ("Reset soft","Reset mixed","Reset keep","Reset hard","Reset merge"):
        mode = op.split()[1]
        require(mode in ("soft","mixed","hard","keep","merge"),"Invalid reset")
        target = oid(a)
        trees.append(target)
        cmd = ["reset","--"+mode,target]
        preview = git("status","--short","-uall").decode(errors="replace")
    elif op in ("Cherry-pick","Revert"):
        targets = [oid(ref) for ref in a.split()]
        require(targets,"Enter one or more revisions in application order")
        trees.extend(targets)
        if op=="Revert": trees.extend(oid(t+"^") for t in targets)
        cmd = (["cherry-pick"] if op=="Cherry-pick" else ["revert","--no-edit"])+targets
        preview = git("show","-s","--format=%h %s",*targets).decode(errors="replace")
    elif op=="Amend old commit":
        target = oid(a)
        require(branch and target!=head,"Choose an older commit on the current branch")
        git("merge-base","--is-ancestor",target,head)
        require(not git("rev-list","--merges",target+".."+head) and
                len(git("rev-list","--parents","-1",target).split())<=2,
                "Amend old commit requires a linear history")
        require(git("diff","--cached","--name-only") and not git("diff","--name-only"),
                "Stage changes and remove unstaged tracked changes first")
        parents = git("rev-list","--parents","-1",target).decode().split()
        base = parents[1] if len(parents)>1 else "--root"
        trees.append(target)
        ranges.append(target+".."+head)
        preview = "Create a fixup and autosquash into "+target+"\n"+git("diff","--cached","--stat").decode()
        cmd = ["commit","--fixup="+target]
    elif op=="Rebase onto":
        base,target = oid(a),oid(b)
        require(branch and base!=head and base!=target,"Choose a local branch, an older excluded base and a different destination")
        git("merge-base","--is-ancestor",base,head)
        span = base+".."+head
        require(not git("rev-list","--merges",span),"Rebase onto requires a linear range")
        require(not git("status","--porcelain","-uno"),"Stash or commit tracked changes first")
        trees.extend([base,target])
        ranges.append(span)
        preview = "Exclude "+base+" and replay onto "+target+"\n"+git("log","--reverse","--oneline",span).decode(errors="replace")
        cmd = ["rebase","--no-autostash","--no-update-refs","--no-rebase-merges","--reapply-cherry-picks","--empty=keep","--onto",target,base]
    elif op in ("Merge","Fast forward","Rebase","Fixup commit"):
        target = oid(a)
        trees.append(target)
        if op=="Rebase": ranges.append(target+".."+head)
        cmd = {"Merge":["merge","--no-edit","--no-overwrite-ignore",target],
               "Fast forward":["merge","--ff-only","--no-overwrite-ignore",target],
               "Rebase":["rebase","--no-autostash",target],
               "Fixup commit":["commit","--fixup="+target]}[op]
    elif op in ("Continue","Abort","Skip"):
        operation = next((v for k,v in [("rebase-merge","rebase"),("rebase-apply","rebase"),
            ("MERGE_HEAD","merge"),("CHERRY_PICK_HEAD","cherry-pick"),("REVERT_HEAD","revert")] if (directory/k).exists()),None)
        sequence = directory/"sequencer"/"todo"
        if not operation and sequence.is_file():
            operation = "revert" if sequence.read_text().startswith("revert ") else "cherry-pick"
        require(operation and not (operation=="merge" and op=="Skip"),"No matching operation in progress")
        cmd = [operation,"--"+op.lower()]
        preview = git("status","--short").decode(errors="replace")
    elif op=="Interactive rebase":
        base = "--root" if a=="--root" else oid(a)
        if base!="--root": git("merge-base","--is-ancestor",base,"HEAD")
        span = "HEAD" if base=="--root" else base+"..HEAD"
        trees.append(head if base=="--root" else base)
        ranges.append(span)
        merges = bool(git("rev-list","--merges",span))
        commits = git("rev-list","--reverse","--topo-order","--no-merges",span).decode().split()
        if merges: preview = "Merge topology retained. Use original order."
        preview += "\n"+"\n".join(str(i+1)+" "+git("show","-s","--format=%h %s",sha).decode().strip() for i,sha in enumerate(commits))
        if not b: return {"text":preview or "No commits after base"}
        todo = []
        seen = set()
        for token in b.split():
            m = re.fullmatch("([pedsfr])([1-9][0-9]*)",token)
            require(m,"Use p1 f2 e3 etc.")
            index = int(m[2])-1
            require(index<len(commits) and index not in seen,"Duplicate or invalid commit")
            if merges: require(index==len(seen) and m[1] in "per","Merge plans allow ordered pick, edit and reword")
            seen.add(index)
            action = dict(p="pick",e="edit",d="drop",s="squash",f="fixup",r="reword")[m[1]]
            if action=="reword": require(c.strip() and b.count("r")==1,"Supply one new message")
            todo.append(action+" "+commits[index])
        require(len(seen)==len(commits),"List every commit exactly once")
        preview += "\n"+"\n".join(todo)
        cmd = ["-c","rebase.abbreviateCommands=false","-c","core.abbrev=40","rebase","-i",*(["--rebase-merges"] if merges else ["--no-rebase-merges"]),"--no-autostash","--no-update-refs","--no-autosquash",base]
    elif op in ("Set author","Reset author"):
        require(not git("diff","--cached","--name-only"),"Unstage changes before editing the author")
        if op=="Set author": require(re.fullmatch(r"[^<>]+ <[^<> ]+@[^<> ]+>",a),"Enter Name <address@example.com>")
        cmd = ["commit","--amend","--no-edit","--reset-author" if op=="Reset author" else "--author="+a]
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
            require(not re.match(r"https://[^/]*@",b),"Use a credential helper instead of credentials in the URL")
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
    elif op=="Start bisect":
        require(not git("status","--porcelain"),"Start with a clean worktree")
        bad,good = oid(a),oid(b)
        trees.extend([bad,good])
        ranges.append(good+"..."+bad)
        cmd = ["bisect","start",bad,good]
    elif op in ("Mark good","Mark bad","Skip revision","End bisect"):
        require(bisecting,"No bisect in progress")
        require(not git("status","--porcelain"),"Preserve local changes first")
        cmd = ["bisect",{"Mark good":"good","Mark bad":"bad","Skip revision":"skip","End bisect":"reset"}[op]]
    elif op.endswith(" worktree"):
        require(Path(a).is_absolute() and str(Path(a).resolve())==a,"Use an absolute canonical path")
        if op in ("Add worktree","Branch worktree"):
            require(not Path(a).exists(),"Choose a new folder")
            if op=="Branch worktree":
                oid("refs/heads/"+b)
                git("check-ref-format","--branch",b)
                cmd = ["worktree","add",a,b]
            else: cmd = ["worktree","add","--detach",a,oid(b)]
        else:
            require("worktree "+a in git("worktree","list","--porcelain","-z").decode().split("\0") and Path(a)!=Path.cwd(),"Choose another registered tree")
            if op=="Remove worktree":
                require(not git("status","--porcelain","--ignored","-uall",cwd=a),"Tree contains changes or ignored files")
            cmd = ["worktree",op.split()[0].lower(),a]
            if op=="Move worktree":
                require(Path(b).is_absolute() and str(Path(b).resolve())==b and not Path(b).exists(),"Choose a new absolute path")
                cmd.append(b)
    else:
        reads = {"Bisect log":["bisect","log"],"Worktrees":["worktree","list"],"Reflog":["reflog","-40"],"Conflicts":["diff","--name-only","--diff-filter=U"],
                 "File history":["log","-40","--oneline","--follow","--",a],"Remotes":["remote"],"Status":["status"]}
        if op=="Compare": reads[op]=["diff","--no-ext-diff","--stat",oid(a),oid(b)]
        return {"text":git(*reads[op]).decode(errors="replace") or "No entries"}
    if op in ("Amend","Fixup commit","Continue","Stash staged"):
        preview += git("diff","--cached","--stat").decode(errors="replace")
    summary = "Git · "+" ".join(json.dumps(arg,ensure_ascii=False) if re.search(r"\s",arg) else arg for arg in cmd)+"\n"+preview
    # Only inspect another repository after validating its registration above.
    def finish_snapshot(h):
        if op in tree_writes or op in resets:
            check_checkout(h,head,directory,trees,ranges,op in resets)
        if op in ("Undo","Redo"):
            require(branch_log(branch)==history,"Branch reflog changed")
            h.update(history)
        if op in ("Remove worktree","Initialize submodule","Update submodule","Deactivate submodule"):
            if (Path(a)/".git").exists():
                check_hidden(h.update,cwd=a)
                require(not git("ls-files","--others","-z",cwd=a),"Preserve local files first")
            else:
                require(not Path(a).exists() or not any(Path(a).iterdir()),"Folder contains local files")
        return h.digest()
    initial = finish_snapshot(state)
    state.update(json.dumps([op,request["args"],head,branch,summary]).encode())
    token = state.hexdigest()
    if "token" not in request: return {"token":token,"text":summary}
    require(request["token"]==token,"Repository changed. Review a fresh preview.")
    require(finish_snapshot(snapshot())==initial,"Repository changed while preparing the operation")
    with tempfile.TemporaryDirectory() as temp:
        if todo:
            editor = Path(temp)/"sequence"
            editor.write_text("#!/usr/bin/env python3\nimport sys\nopen(sys.argv[1],'w').write("+repr("\n".join(todo)+"\n")+")\n")
            if merges:
                actions = {line.split()[1]:line.split()[0] for line in todo}
                editor.write_text("#!/usr/bin/env python3\nimport sys\nactions="+repr(actions)+"\n"+"""
path=sys.argv[1]
lines=open(path).readlines()
for i,line in enumerate(lines):
    if line.startswith('pick '):
        key,=[sha for sha in actions if sha.startswith(line.split()[1])]
        lines[i]=actions.pop(key)+line[4:]
if actions: sys.exit('Git omitted planned commits')
open(path,'w').writelines(lines)
""")
            editor.chmod(0o700)
            env["GIT_SEQUENCE_EDITOR"]=str(editor)
            if "r" in b:
                message = Path(temp)/"message"
                message.write_text("#!/usr/bin/env python3\nimport sys\np=sys.argv[1]\nif not open(p).read().startswith('# This is a combination'):\n open(p,'w').write("+repr(c+"\n")+")\n")
                message.chmod(0o700)
                env["GIT_EDITOR"]=str(message)
        if external:
            proc = subprocess.run(cmd,input=b"",capture_output=True,env=env)
            require(not proc.returncode,(proc.stderr+proc.stdout).decode(errors="replace"))
            result = proc.stdout
        elif export:
            with write_path.open("xb") as f: f.write(data)
            result = str(write_path).encode()
        elif rename:
            # Serialize with Git files-backend stash updates. Only the message changes.
            lock = common/"refs/stash.lock"
            with lock.open("xb") as held:
                try:
                    require(log.read_bytes()==original,"Stashes changed")
                    replace(log,original,data)
                finally:
                    if lock.exists() and os.path.samefile(lock,held.fileno()): lock.unlink()
            result = b""
        elif write_path:
            if existed: replace(write_path,original,data)
            else:
                require(not original,"Ignore file disappeared")
                with write_path.open("xb") as f: f.write(data)
            result = b""
        elif op=="Amend old commit":
            result = git(*cmd)
            env["GIT_SEQUENCE_EDITOR"] = "true"
            try:
                result += git("rebase","-i","--autosquash","--no-autostash","--no-update-refs",base)
            except ValueError as error:
                raise ValueError("Fixup commit created; inspect status and continue or abort rebase: "+str(error))
        else: result = git(*cmd,data=data)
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
