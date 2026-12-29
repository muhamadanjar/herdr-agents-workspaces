import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {transaction} from "../mods/git-panel/transaction.js";

function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),"native-git-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const env={HOME:home,PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:"1",LC_ALL:"C"};
  const run=(program,...args)=>execFileSync(program,args,{cwd:home,env,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trimEnd();
  const git=(...args)=>run("git",...args);
  const write=(name,value)=>writeFileSync(join(home,name),value+"\n");
  const read=name=>readFileSync(join(home,name),"utf8");
  const commit=message=>{git("add","-A");git("commit","-m",message)};
  git("init","-b","main");
  git("config","user.email","native@example.invalid");
  git("config","user.name","Scratch");
  write("file","base");
  commit("initial");
  const request=(op,...args)=>({op,args,head:git("rev-parse","HEAD"),branch:git("branch","--show-current")||null});
  const execute=r=>JSON.parse(run("python3","-I","-c",transaction,JSON.stringify(r)));
  const preview=(...fields)=>{
    const r=request(...fields),result=execute(r);
    assert.ok(result.token,result.error||result.text);
    return {...r,token:result.token};
  };
  const apply=(...fields)=>{
    const result=execute(preview(...fields));
    assert.ok(!result.error,result.error);
    return result.text;
  };
  return {home,env,git,write,read,commit,request,execute,preview,apply};
}

test("literal path, stage and unstage one line, discard line and hunk",t=>{
  const {write,git,read,commit,apply,request,execute}=fixture(t);
  write("x*","one");write("xyz","one");commit("paths");
  for(const name of ["x*","xyz"])write(name,"one\ntwo\nthree");
  assert.match(execute(request("Stage selection","x*")).text,/2 \+three/);
  apply("Stage selection","x*","1","2");
  assert.equal(git("show",":x*"),"one\nthree");
  assert.equal(git("show",":xyz"),"one");
  apply("Unstage selection","x*","1","1");
  assert.equal(git("show",":x*"),"one");
  apply("Discard selection","x*","1","1");
  assert.equal(read("x*"),"one\nthree\n");
  apply("Discard selection","x*","1");
  assert.equal(read("x*"),"one\n");
  assert.equal(read("xyz"),"one\ntwo\nthree\n");
  assert.ok(execute(request("Discard selection","../file","1")).error);
});

test("reject changed file, changed target, changed HEAD, tampered request",t=>{
  const {write,git,commit,preview,execute,read}=fixture(t);
  git("branch","other");
  write("file","first");
  let r=preview("Discard selection","file","1");
  write("file","second");
  assert.match(execute(r).error,/changed/);
  assert.equal(read("file"),"second\n");
  r=preview("Reset hard","other");
  assert.ok(execute({...r,op:"Reset mixed"}).error);
  commit("next");
  assert.match(execute(r).error,/HEAD changed/);
  r=preview("Reset hard","other");
  git("branch","-f","other","HEAD");
  assert.match(execute(r).error,/changed/);
});

test("merge conflict, abort, retry, resolve and continue",t=>{
  const {write,git,commit,preview,execute,apply,read}=fixture(t);
  git("switch","-c","topic");write("file","topic");commit("topic");
  git("switch","main");write("file","local");commit("local");
  for(const abort of [true,false]){
    assert.match(execute(preview("Merge","topic")).error,/CONFLICT/);
    assert.match(git("status","--short"),/UU/);
    if(abort) { apply("Abort");assert.equal(read("file"),"local\n"); }
  }
  apply("Take theirs","file");
  apply("Mark resolved","file");
  apply("Continue");
  assert.equal(read("file"),"topic\n");
  assert.equal(git("status","--short"),"");
  assert.equal(git("show","-s","--format=%P").split(" ").length,2);
});

test("interactive rebase reorders, rewords, fixes up and drops",t=>{
  const {write,git,commit,apply,request,execute}=fixture(t);
  for(const name of ["A","B","C","D"]) {write(name,name);commit(name)}
  const base=git("rev-parse","HEAD~4");
  assert.ok(execute(request("Interactive rebase",base,"p1")).error);
  apply("Interactive rebase",base,"r2 p1 f3 d4","renamed");
  assert.equal(git("log","--format=%s"),"A\nrenamed\ninitial");
  assert.equal(git("ls-files"),"A\nB\nC\nfile");
});

test("rebase conflict can continue and cherry-pick conflict can abort",t=>{
  const {git,write,commit,preview,execute,apply}=fixture(t);
  git("switch","-c","topic");write("file","topic");commit("topic");
  git("switch","main");write("file","local");commit("local");
  assert.match(execute(preview("Cherry-pick","topic")).error,/CONFLICT/);
  apply("Abort");
  assert.match(execute(preview("Rebase","topic")).error,/CONFLICT/);
  apply("Take theirs","file");apply("Mark resolved","file");apply("Continue");
  assert.equal(git("branch","--show-current"),"main");
  assert.equal(git("log","--format=%s"),"local\ntopic\ninitial");
});

test("stash tracked, staged, keep index, untracked and literal file",t=>{
  const {git,write,apply,read,home}=fixture(t);
  write("file","tracked");write("extra","extra");apply("Stash tracked");
  assert.equal(read("file"),"base\n");assert.equal(read("extra"),"extra\n");
  write("file","index");git("add","file");apply("Stash keep index");
  assert.equal(git("show",":file"),"index");
  assert.ok(!existsSync(join(home,"extra")));
  apply("Stash staged");assert.equal(read("file"),"base\n");
  write("x*","literal");write("xyz","other");apply("Stash file","x*");
  assert.equal(read("xyz"),"other\n");assert.ok(!existsSync(join(home,"x*")));
  apply("Stash untracked too");assert.equal(git("status","--short"),"");
});

test("branch, tag, worktree lock, dirty-tree refusal and removal",t=>{
  const {home,git,apply,execute,request}=fixture(t);
  git("branch","side");apply("Rename branch","side","topic");
  apply("Annotated tag","one","topic","release");
  assert.equal(git("cat-file","-t","one"),"tag");
  const path=join(home,"linked");
  apply("Add worktree",path,"one");apply("Lock worktree",path);apply("Unlock worktree",path);
  writeFileSync(join(path,"dirty"),"keep");
  assert.ok(execute(request("Remove worktree",path)).error);
  rmSync(join(path,"dirty"));apply("Remove worktree",path);
  assert.ok(!existsSync(path));
});

test("force push uses an explicit lease even after another writer pushes",t=>{
  const {git,apply,write,commit,preview,execute,home}=fixture(t);
  const bare=join(home,".git","remote.git");
  git("init","--bare",bare);apply("Add remote","origin",bare);
  git("push","-u","origin","main");
  const old=git("rev-parse","HEAD");
  write("file","new");commit("new");
  const next=git("rev-parse","HEAD");
  git("push","origin","main");
  write("file","concurrent");commit("concurrent");
  const concurrent=git("rev-parse","HEAD");
  git("push","origin","HEAD:refs/heads/other");
  apply("Reset hard",old);
  const r=preview("Force push","origin","main");
  git("--git-dir="+bare,"update-ref","refs/heads/main",concurrent);
  assert.match(execute(r).error,/stale info|rejected/);
  git("--git-dir="+bare,"update-ref","refs/heads/main",next);
  apply("Force push","origin","main");
  assert.equal(git("--git-dir="+bare,"rev-parse","main"),old);
});

test("block resolution keeps both sides, then continues",t=>{
  const {write,git,commit,preview,execute,apply,read}=fixture(t);
  git("switch","-c","topic");write("file","topic");commit("topic");
  git("switch","main");write("file","local");commit("local");
  assert.match(execute(preview("Merge","topic")).error,/CONFLICT/);
  apply("Resolve block","file","1","both");
  assert.equal(read("file"),"local\ntopic\n");
  apply("Mark resolved","file");apply("Continue");
  assert.equal(git("status","--short"),"");
});

test("soft, mixed, hard, keep, merge and ignored collision protection",t=>{
  const {write,git,commit,apply,execute,request,read}=fixture(t);
  const base=git("rev-parse","HEAD");
  write("other","added");commit("other");
  const next=git("rev-parse","HEAD");
  apply("Reset soft",base);assert.equal(git("status","--short"),"A  other");
  apply("Reset mixed",base);assert.equal(git("status","--short"),"?? other");
  write(".gitignore","other");write("other","preserve");
  assert.match(execute(request("Reset hard",next)).error,/Untracked/);
  assert.equal(read("other"),"preserve\n");
  git("add","-f","other");apply("Reset hard",next);
  apply("Reset keep",base);apply("Reset merge",next);
  assert.equal(read("other"),"added\n");
});

test("cherry-pick, revert, bisect and reflog",t=>{
  const {write,git,commit,apply,request,execute}=fixture(t);
  git("switch","-c","topic");write("topic","one");commit("topic");
  git("switch","main");apply("Cherry-pick","topic");
  apply("Revert","HEAD");assert.equal(git("ls-files"),"file");
  apply("Start bisect","HEAD","HEAD~2");
  assert.match(execute(request("Bisect log")).text,/bisect start/);
  apply("Mark good");apply("End bisect");
  assert.equal(git("branch","--show-current"),"main");
  assert.match(execute(request("Reflog")).text,/checkout/);
});

test("branch worktree can move, and its HEAD is independent",t=>{
  const {home,git,apply}=fixture(t);
  const start=join(home,"linked"),dest=join(home,"moved");
  git("branch","topic");
  apply("Branch worktree",start,"topic");apply("Move worktree",start,dest);
  assert.equal(git("-C",dest,"branch","--show-current"),"topic");
  assert.equal(git("branch","--show-current"),"main");
  apply("Remove worktree",dest);
});

test("dock exports only the three native views",()=>{
  const layout=readFileSync("layouts/herdr-personal.json","utf8");
  function find(node){
    return node.id==="git-modes" ? node : node.children?.map(find).find(Boolean);
  }
  assert.deepEqual(find(JSON.parse(layout)).children.map(x=>x.id),["git-panel","git-diff","file-editor"]);
  for(const source of [layout,...["main.js","mod.json"].map(f=>readFileSync("mods/git-dock/"+f,"utf8"))])
    assert.doesNotMatch(source,/lazygit|git-advanced|git-screen|git-header/i);
});

test("selected line ranges, author metadata and ordered cherry-picks",t=>{
  const {write,git,apply,commit}=fixture(t);
  write("file","base\n1\n2\n3\n4");
  apply("Stage selection","file","1","1,3-4");
  assert.equal(git("show",":file"),"base\n1\n3\n4");
  commit("lines");
  apply("Set author","Another <another@example.invalid>");
  assert.equal(git("log","-1","--format=%an"),"Another");
  apply("Reset author");
  assert.equal(git("log","-1","--format=%an"),"Scratch");
  git("switch","-c","topic");write("a","a");commit("a");write("b","b");commit("b");
  git("switch","main");apply("Cherry-pick","topic~1 topic");
  assert.equal(git("log","-2","--format=%s"),"b\na");
});

test("recovery stash can restore staged content or create a branch",t=>{
  const {write,git,apply}=fixture(t);
  write("file","index");git("add","file");apply("Stash staged");
  apply("Apply stash with index","0");assert.equal(git("show",":file"),"index");
  apply("Stash staged");apply("Branch from stash","0","rescue");
  assert.equal(git("branch","--show-current"),"rescue");
  assert.equal(git("show",":file"),"index");
  assert.equal(git("stash","list").split("\n").length,2);
});

test("fetch, set upstream, pull strategies and remote lifecycle use a local bare remote",t=>{
  const {home,git,apply,write,commit}=fixture(t);
  const bare=join(home,".git","bare.git");
  git("init","--bare",bare);
  apply("Add remote","temp",bare);apply("Rename remote","temp","origin");
  apply("Set remote URL","origin",bare);
  const base=git("rev-parse","HEAD");
  write("incoming","incoming");commit("incoming");
  const tip=git("rev-parse","HEAD");
  git("push","origin","main");apply("Fetch remote","origin");
  apply("Set upstream","main","origin/main");
  assert.equal(git("rev-parse","@{u}"),tip);
  for(const mode of ["ff","merge","rebase"]){
    apply("Reset hard",base);apply("Pull "+mode,"origin","main");
    assert.equal(git("rev-parse","HEAD"),tip);
  }
  apply("Remove remote","origin");assert.equal(git("remote"),"");
});

test("root and merge plans preserve both parents",t=>{
  const {git,write,apply,commit}=fixture(t);
  apply("Interactive rebase","--root","r1","root edit");
  assert.equal(git("log","-1","--format=%s"),"root edit");
  git("switch","-c","side");write("side","s");commit("side");
  git("switch","main");write("main","m");commit("main");
  git("merge","--no-edit","side");
  const tree=git("rev-parse","HEAD^{tree}");
  apply("Interactive rebase","--root","r1 p2 p3","new root");
  assert.equal(git("rev-parse","HEAD^{tree}"),tree);
  assert.equal(git("log","-1","--format=%P").split(" ").length,2);
  assert.match(git("log","--format=%s"),/new root/);
});

test("multi-hunk export and staging, ignore rules, coauthor and reflog undo",t=>{
  const {git,write,apply,commit,home,read}=fixture(t);
  const lines=Array.from({length:24},(_,i)=>String(i));
  write("file",lines.join("\n"));commit("many");
  lines[1]="first";lines[20]="second";write("file",lines.join("\n"));
  const out=join(home,"custom.patch");
  apply("Export patch","file","1,2","",out);
  assert.match(read("custom.patch"),/first[\s\S]*second/);
  git("apply","--reverse","--check",out);
  rmSync(out);
  apply("Stage selection","file","1,2","1-2;1-2");
  assert.equal(git("diff"),"");
  commit("both");
  apply("Co-author","Other <other@example.org>");
  assert.match(git("log","-1","--format=%B"),/Co-authored-by/);
  const tip=git("rev-parse","HEAD");
  apply("Undo");assert.notEqual(git("rev-parse","HEAD"),tip);
  apply("Redo");assert.equal(git("rev-parse","HEAD"),tip);
  apply("Ignore rule","*.tmp","add");assert.equal(read(".gitignore"),"*.tmp\n");
  apply("Ignore rule","*.tmp","remove");assert.equal(read(".gitignore"),"");
});

test("stash message changes in place, flow integrates and keeps topic",t=>{
  const {git,write,apply,commit}=fixture(t);
  for(const text of ["a","b"]){write("file",text);apply("Stash tracked","",text)}
  const before=git("stash","list","--format=%H");
  apply("Rename stash","1","updated");
  assert.equal(git("stash","list","--format=%H"),before);
  assert.match(git("stash","list"),/stash@\{1\}: updated/);
  git("branch","develop");
  apply("Flow start","feature","ui");write("ui","ok");commit("ui");
  git("switch","develop");apply("Flow integrate","feature","ui");
  assert.equal(git("rev-parse","HEAD^2"),git("rev-parse","feature/ui"));
});

test("module lifecycle rejects dirty content and stale deactivation",t=>{
  const {home,git,apply,preview,execute,request,write,commit}=fixture(t);
  const source=join(home,".git","dependency.git");
  git("clone","--bare",".",source);
  git("-c","protocol.file.allow=always","submodule","add",source,"dep");
  commit("module");
  assert.match(execute(request("Submodules")).text,/dep/);
  apply("Sync submodule","dep");
  apply("Update submodule","dep");
  const r=preview("Deactivate submodule","dep");
  write("dep/local","preserve");
  assert.ok(execute(r).error);
  rmSync(join(home,"dep/local"));
  git("-C","dep","update-index","--assume-unchanged","file");
  const hidden=preview("Deactivate submodule","dep");
  write("dep/file","mine");
  assert.ok(execute(hidden).error);
  assert.ok(execute(request("Deactivate submodule","dep")).error);
  assert.equal(readFileSync(join(home,"dep/file"),"utf8"),"mine\n");
  write("dep/file","base");
  git("-C","dep","update-index","--no-assume-unchanged","file");
  apply("Deactivate submodule","dep");
  apply("Initialize submodule","dep");
  assert.equal(git("-C","dep","show","HEAD:file"),"base");
});

test("PR clients receive pinned branch arguments without contacting a forge",t=>{
  const {env,home,git,apply,read,write}=fixture(t);
  const bin=join(home,".git");
  env.PATH=bin+":"+env.PATH;
  const bare=join(bin,"remote.git");
  git("branch","feature");git("switch","feature");git("clone","--bare",".",bare);
  write(".git/git",'#!/bin/sh\nif [ "$1" = "--literal-pathspecs" ] && [ "$4" = "ls-remote" ]; then exec /usr/bin/git ls-remote --heads .git/remote.git; fi\nexec /usr/bin/git "$@"');
  const {chmodSync}=process.getBuiltinModule("fs");
  chmodSync(join(bin,"git"),0o700);
  for(const client of ["gh","glab"]){
    write(".git/"+client,'#!/bin/sh\nprintf "%s\\n" "$@" >.git/sent');
    chmodSync(join(bin,client),0o700);
    git("config","remote.origin.url","https://"+(client==="gh"?"github":"gitlab")+".com/team/scratch.git");
    apply("Create PR","main","title","body");
    assert.match(read(".git/sent"),/feature[\s\S]*main[\s\S]*title[\s\S]*body/);
  }
});

test("external diff tool receives literal file arguments, unknown tool refused",t=>{
  const {git,apply,execute,request,write,read}=fixture(t);
  git("config","difftool.meld.cmd",'cat "$REMOTE" >.git/viewed');
  write("file","view");
  assert.ok(execute(request("External diff","file","invalid")).error);
  apply("External diff","file","meld");
  assert.equal(read(".git/viewed"),"view\n");
});

test("ignored collisions block fresh previews and stale execution",t=>{
  const {git,write,commit,preview,request,execute,read}=fixture(t);
  write(".gitignore","private");commit("ignore");
  git("switch","-c","incoming");
  write("private","incoming");git("add","-f","private");commit("add private");
  git("switch","main");
  const operations=["Rebase","Cherry-pick","Reset keep","Reset merge","Reset hard","Merge","Fast forward"];
  const pending=operations.map(op=>preview(op,"incoming"));
  write("private","local");
  for(const r of pending){
    assert.ok(execute(r).error,r.op);
    assert.ok(execute(request(r.op,"incoming")).error,r.op);
    assert.equal(read("private"),"local\n");
    assert.equal(git("rev-parse","HEAD"),r.head);
  }
});

for(const flag of ["--assume-unchanged","--skip-worktree"]){
  test("hidden edits block restore and reset with "+flag,t=>{
    const {git,write,commit,preview,request,execute,read}=fixture(t);
    write("file","next");commit("next");
    git("update-index",flag,"file");
    const pending=[preview("Restore file","file","HEAD~"),preview("Reset hard","HEAD~")];
    write("file","mine");
    assert.equal(git("status","--porcelain"),"");
    for(const r of pending){
      assert.ok(execute(r).error,r.op);
      assert.ok(execute(request(r.op,...r.args)).error,r.op);
      assert.equal(read("file"),"mine\n");
      assert.equal(git("rev-parse","HEAD"),r.head);
    }
  });
}

test("worktree removal refuses a hidden edit after preview",t=>{
  const {home,git,apply,preview,request,execute,read}=fixture(t);
  const path=join(home,"linked");
  apply("Add worktree",path,"HEAD");
  git("-C",path,"update-index","--assume-unchanged","file");
  const pending=preview("Remove worktree",path);
  writeFileSync(join(path,"file"),"mine");
  assert.ok(execute(pending).error);
  assert.ok(execute(request("Remove worktree",path)).error);
  assert.equal(read("linked/file"),"mine");
});

test("missing hidden file fails closed without changing index flags",t=>{
  const {home,git,execute,request}=fixture(t);
  git("update-index","--skip-worktree","file");
  rmSync(join(home,"file"));
  assert.ok(execute(request("Reset hard","HEAD")).error);
  assert.equal(git("ls-files","-v"),"S file");
  assert.ok(!existsSync(join(home,"file")));
});

test("unrelated ignored files survive stash and cherry-pick",t=>{
  const {git,write,commit,apply,read}=fixture(t);
  write(".gitignore",".env");commit("ignore");
  git("switch","-c","topic");write("topic","change");commit("topic");
  git("switch","main");write(".env","secret");write("file","local");
  apply("Stash tracked");
  assert.equal(read(".env"),"secret\n");
  apply("Cherry-pick","topic");
  assert.equal(read("topic"),"change\n");
  assert.equal(read(".env"),"secret\n");
});

test("undo and redo multiple branch reflog steps",t=>{
  const {git,write,commit,apply}=fixture(t);
  const initial=git("rev-parse","HEAD");
  write("one","1");commit("one");
  const first=git("rev-parse","HEAD");
  write("two","2");commit("two");
  const second=git("rev-parse","HEAD");
  apply("Undo","2");assert.equal(git("rev-parse","HEAD"),initial);
  apply("Redo","1");assert.equal(git("rev-parse","HEAD"),first);
  apply("Redo","1");assert.equal(git("rev-parse","HEAD"),second);
});

test("rebase onto excludes the marked base and keeps unrelated ignored data",t=>{
  const {git,write,commit,apply,read}=fixture(t);
  write(".gitignore",".env");commit("ignore");
  const base=git("rev-parse","HEAD");
  git("switch","-c","feature");write("feature","feature");commit("feature");
  git("switch","main");write("target","target");commit("target");
  const target=git("rev-parse","HEAD");
  git("switch","feature");write(".env","secret");
  apply("Rebase onto",base,target);
  assert.equal(git("rev-parse","HEAD^"),target);
  assert.equal(read("feature"),"feature\n");
  assert.equal(read(".env"),"secret\n");
});

test("amend staged changes into an older commit",t=>{
  const {git,write,commit,apply}=fixture(t);
  write("one","before");commit("one");
  const target=git("rev-parse","HEAD");
  write("two","later");commit("two");
  write("one","after");git("add","one");
  apply("Amend old commit",target);
  assert.equal(git("log","-2","--format=%s"),"two\none");
  assert.equal(git("show","HEAD~1:one"),"after");
  assert.equal(git("show","HEAD:two"),"later");
  assert.equal(git("status","--porcelain"),"");
});
