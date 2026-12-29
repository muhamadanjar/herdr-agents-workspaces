import { div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { exec } from "herdr";
import * as C from "./controls.js";
import { transaction } from "./transaction.js";

const file = "Repository-relative file";
const revision = "Revision";
const selection = [file,"Hunks · 1,3 or blank to list","Lines per hunk · 1,3-5;2 or blank for all"];
const remote = ["Remote","Remote branch"];
const path = ["Absolute worktree path"];
const groups = {
  "Changes": {
    "Export patch":[...selection,"New absolute .patch path"],
    "External diff":[file,"Tool · meld, kdiff3, opendiff, kompare, diffuse, tkdiff, bc, winmerge"],
    "Ignore rule":["Repository .gitignore pattern","add or remove"],
    Status: [], "Stage selection":selection, "Unstage selection":selection, "Discard selection":selection,
    "Restore file":[file,revision], "File history":[file],
  },
  "Stashes": { "Rename stash":["Stash number","Message"], "Apply stash with index":["Stash number"], "Branch from stash":["Stash number","New branch"], ...Object.fromEntries(["Stash tracked","Stash staged","Stash keep index","Stash untracked too","Stash file"]
    .map(name => [name,[name==="Stash file"?file:null,"Optional message"]]))},
  "Merge and resolve": {
    Conflicts:[], Merge:[revision], "Fast forward":[revision], Rebase:[revision], "Rebase onto":["Excluded base","Destination revision"],
    "Resolve block":[file,"Block number · blank to list","ours, theirs or both"], "Take ours":[file], "Take theirs":[file], "Mark resolved":[file], Continue:[], Skip:[], Abort:[],
  },
  "Commits": {
    Undo:["Steps · blank for one"], Redo:["Steps · blank for one"], "Co-author":["Name <email>"],
    "Interactive rebase":["Excluded base or --root","Plan · blank to list commits","New message for reword"],
    "Cherry-pick":[revision], Revert:[revision], "Fixup commit":[revision], "Amend old commit":[revision], Amend:["New HEAD message"],
    "Set author":["Name <address@example.com>"], "Reset author":[],
    Compare:["From revision","To revision"], Reflog:[],
    ...Object.fromEntries(["soft","mixed","hard","keep","merge"].map(mode=>["Reset "+mode,[revision]])),
  },
  "Git Flow": {
    "Flow start":["feature, release or hotfix","Name","Base branch · optional"],
    "Flow integrate":["feature, release or hotfix","Name","Target branch · optional"],
  },
  "Submodules": {
    Submodules:[], "Add submodule":["Path","HTTPS URL"],
    "Initialize submodule":["Path"], "Update submodule":["Path"], "Sync submodule":["Path"], "Deactivate submodule":["Path"],
  },
  "Bisect": {"Start bisect":["Bad revision","Good revision"],"Mark good":[],"Mark bad":[],"Skip revision":[],"Bisect log":[],"End bisect":[]},
  "Branches and tags": {
    "Rename branch":["Local branch","New name"],"Set upstream":["Local branch","Tracking branch e.g. origin/main"],
    "Annotated tag":["Tag name",revision,"Tag message"],
  },
  "Network": {
    "Create PR":["Base branch on origin","Title","Description"], Remotes:[], "Add remote":["Remote","URL"],"Set remote URL":["Remote","URL"],
    "Rename remote":["Remote","New name"],"Remove remote":["Remote"],"Fetch remote":["Remote"],
    "Pull ff":remote,"Pull merge":remote,"Pull rebase":remote,"Force push":remote,
  },
  "Worktrees": {
    Worktrees:[], "Add worktree":[...path,revision],"Branch worktree":[...path,"Existing local branch"],"Move worktree":[...path,"New absolute path"],"Lock worktree":path,"Unlock worktree":path,"Remove worktree":path,
  },
};

export class Operations {
  constructor(panel) {
    this.panel = panel;
    this.shortcuts = {};
    try { this.shortcuts = JSON.parse(localStorage.getItem("operations.shortcuts") || "{}"); } catch {}
    this.shortcut = InputState.new({placeholder:"Shortcut letter"});
    panel.handle.focus();
    this.context = panel.context;
    this.root = panel.root;
    this.on = panel.on;
    this.head = panel.status.oid;
    const scope = JSON.stringify([panel.context,panel.root,panel.on,this.head,panel.status.branch]);
    if(panel.pickQueue?.scope!==scope) panel.pickQueue={scope,items:[]};
    this.queue=panel.pickQueue.items;
    this.branch = panel.status.branch;
    this.selected = panel.sel?.kind === "commit" ? panel.sel.sha : "";
  }

  current() {
    const p = this.panel;
    return p.root===this.root && p.on===this.on && p.key()===this.context && p.context===this.context;
  }

  choose(name) {
    this.op = name;
    this.result = null;
    this.inputs = groups[this.group][name].map(label=>{
      if (!label) return null;
      const field = InputState.new({value:name==="Cherry-pick" && this.queue.length ? this.queue.join(" ") : label===file ? this.file || "" : label===revision || label.startsWith("Excluded base") ? this.selected : "",placeholder:label});
      field.on("change",(_e,cx)=>{ this.result=null; cx.notify(); });
      return field;
    });
  }

  submit(cx, token) {
    const p = this.panel;
    if (!this.current() || this.running || p.busy || token !== this.result?.token) return;
    const request = {op:this.op, args:this.inputs.map(f=>f?.value()??""), head:this.head, branch:this.branch, token};
    this.running = true;
    this.result = null;
    cx.notify();
    p.after(cx, async cx=>{
      try {
        if (!this.current() || p.busy || p.operations!==this || !p.shows()) throw Error("Source changed. Open Operations again.");
        const r = await exec("python3",["-I","-c",transaction,JSON.stringify(request)],{cwd:this.root,on:this.on,timeout:120000});
        if (r.code!==0) throw Error(r.stderr || "Python 3 is required on the repository machine.");
        this.result = JSON.parse(r.stdout);
        if(token && !this.result.error && this.op==="Cherry-pick") this.queue.length=0;
      } catch(e) {
        this.result = {error:String(e)+" · Refresh status before retrying."};
      } finally {
        this.running=false;
        if (token && this.current()) { p.stale=true; p.refresh(cx); }
        cx.notify();
      }
    });
  }

  render(t) {
    const p = this.panel;
    const button = (label,action,kind)=>C.button(t,"operation-"+label,label,cx=>{action(cx);cx.notify();},{off:!!this.running,kind});
    const back = ()=>{
      this.result=null;
      if(this.op) this.op=null;
      else this.group=null;
    };
    const body = v_flex().id("operations-body").flex_1().min_h(0).overflow_y_scroll().gap(7).p(9);
    const line = (text,color=t.foreground)=>div().flex_none().text_color(color).child(text);
    const page = v_flex().track_focus(p.handle).on_key_down((event,cx)=>{
      if(this.op || this.running || event.is_held || Object.values(event.modifiers??{}).some(Boolean)) return;
      const name=this.shortcuts[event.key];
      const group=Object.keys(groups).find(key=>Object.prototype.hasOwnProperty.call(groups[key],name));
      if(!group) return;
      this.group=group;
      this.choose(name);
      cx.stop_propagation();
      cx.notify();
    }).size_full().text_size(12).text_color(t.foreground)
      .child(h_flex().p(7).gap(5).items_center()
        .child(button("Git",()=>{p.operations=null; p.stale=true;}))
        .when(!!this.group,e=>e.child(button("Back",back)))
        .child(div().flex_1().truncate().child(this.op || this.group || "Operations")))
      .child(line((this.on || "Local")+" · "+this.root,t.muted))
      .child(line((this.branch || "Detached")+" · "+(this.head?.slice(0,12) || "Unborn"),t.muted));
    if (this.head!==p.status.oid || this.branch!==p.status.branch)
      body.child(line("HEAD changed. Reopen Operations to use the new revision.",t.ansi3));
    if (!this.op) {
      if(this.group==="Commits"){
        if(this.selected && !this.queue.includes(this.selected))
          body.child(button("Queue "+this.selected.slice(0,9),()=>this.queue.push(this.selected)).flex_none());
        for(const sha of this.queue)
          body.child(button("Remove "+sha.slice(0,9),()=>this.queue.splice(this.queue.indexOf(sha),1)).flex_none());
      }
      for(const name of Object.keys(this.group ? groups[this.group] : groups))
        body.child(button(name,()=>this.group ? this.choose(name) : this.group=name).flex_none());
      for(const [key,name] of Object.entries(this.shortcuts)) body.child(line(key+" · "+name,t.muted));
      return page.child(body);
    }
    if(["Cherry-pick","Revert"].includes(this.op)) body.child(line("Enter revisions separated by spaces in the order to apply them."));
    if(this.op==="Force push") body.child(line("Replaces remote history with HEAD. The lease uses the locally tracked remote tip.",t.ansi3));
    if(this.op==="Reset hard") body.child(line("Permanently discards staged and unstaged tracked changes.",t.ansi3));
    if(this.op==="Discard selection") body.child(line("Permanently removes the selected working changes.",t.ansi3));
    if(this.op==="Interactive rebase") body.child(line("Order oldest first. Use p1 f2 r3 for pick, fixup and reword. Also e edit, s squash, d drop. List each number once."));
    if(this.op==="Create PR") body.child(line("Confirmation publishes to origin through gh or glab.",t.ansi3));
    if(this.op==="Undo" || this.op==="Redo") body.child(line("Moves the current clean branch to its previous reflog tip. Review both IDs.",t.ansi3));
    if(this.op==="Export patch" || this.op.endsWith(" selection")) body.child(line("Preview without a hunk number first. Signs show the change to apply. For discard and unstage they are reversed."));
    if(this.op.startsWith("Take ")) body.child(line("Overwrites the working file. During rebase ours is the new base. Inspect in Editor before marking resolved."));
    const token=this.result?.token;
    this.inputs.forEach((input,i)=>{
      if(input) body.child(line(groups[this.group][this.op][i],t.muted)).child(C.field(t,input,{place:"dialog"}));
    });
    if(token) body.child(line("Confirm "+this.op+" only after reviewing below. Changes may overwrite files or rewrite history.",t.ansi3));
    body.child(button(this.running?"Running…":token?"Confirm "+this.op:"Preview",cx=>this.submit(cx,token),token?"red":"primary").flex_none());
    for(const text of (this.result?.error || this.result?.text || "").split("\n"))
      body.child(line(text,this.result?.error?t.ansi1:t.foreground));
    if(!token && !this.running) {
      body.child(line("Operations shortcut · a–z, blank to clear",t.muted))
        .child(C.field(t,this.shortcut,{place:"dialog"}))
        .child(button("Save shortcut",()=>{
          const key=this.shortcut.value().trim().toLowerCase();
          if(key && !/^[a-z]$/.test(key)) {this.result={error:"Choose one letter"};return;}
          if(key && this.shortcuts[key] && this.shortcuts[key]!==this.op){this.result={error:"Already assigned to "+this.shortcuts[key]};return;}
          for(const k of Object.keys(this.shortcuts)) if(this.shortcuts[k]===this.op) delete this.shortcuts[k];
          if(key) this.shortcuts[key]=this.op;
          localStorage.setItem("operations.shortcuts",JSON.stringify(this.shortcuts));
          back();
          p.handle.focus();
        }).flex_none());
    }
    return page.child(body);
  }
}
