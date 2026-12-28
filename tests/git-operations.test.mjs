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
  return {home,git,write,read,commit,request,execute,preview,apply};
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
  git("push","origin","main");apply("Reset hard",old);
  const r=preview("Force push","origin","main");
  git("--git-dir="+bare,"update-ref","refs/heads/main",old);
  assert.match(execute(r).error,/stale info|rejected/);
  git("--git-dir="+bare,"update-ref","refs/heads/main",next);
  apply("Force push","origin","main");
  assert.equal(git("--git-dir="+bare,"rev-parse","main"),old);
});
