import { div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { exec } from "herdr";
import * as C from "./controls.js";
import { transaction } from "./transaction.js";

const file = "Repository-relative file";
const revision = "Revision";
const selection = [file,"Hunk number · blank to list","Changed line number · blank for entire hunk"];
const remote = ["Remote","Remote branch"];
const path = ["Absolute worktree path"];
const groups = {
  "Changes": {
    Status: [], "Stage selection":selection, "Unstage selection":selection, "Discard selection":selection,
    "Restore file":[file,revision], "File history":[file],
  },
  "Stashes": Object.fromEntries(["Stash tracked","Stash staged","Stash keep index","Stash untracked too","Stash file"]
    .map(name => [name,[name==="Stash file"?file:null,"Optional message"]])),
  "Merge and resolve": {
    Conflicts:[], Merge:[revision], "Fast forward":[revision], Rebase:[revision],
    "Take ours":[file], "Take theirs":[file], "Mark resolved":[file], Continue:[], Skip:[], Abort:[],
  },
  "Commits": {
    "Interactive rebase":["Base revision · excluded","Plan · blank to list commits","New message for reword"],
    "Cherry-pick":[revision], Revert:[revision], "Fixup commit":[revision], Amend:["New HEAD message"],
    Compare:["From revision","To revision"], Reflog:[],
    ...Object.fromEntries(["soft","mixed","hard","keep","merge"].map(mode=>["Reset "+mode,[revision]])),
  },
  "Branches and tags": {
    "Rename branch":["Local branch","New name"],"Set upstream":["Local branch","Tracking branch e.g. origin/main"],
    "Annotated tag":["Tag name",revision,"Tag message"],
  },
  "Network": {
    Remotes:[], "Add remote":["Remote","URL"],"Set remote URL":["Remote","URL"],
    "Rename remote":["Remote","New name"],"Remove remote":["Remote"],"Fetch remote":["Remote"],
    "Pull ff":remote,"Pull merge":remote,"Pull rebase":remote,"Force push":remote,
  },
  "Worktrees": {
    Worktrees:[], "Add worktree":[...path,revision],"Lock worktree":path,"Unlock worktree":path,"Remove worktree":path,
  },
};

export class Operations {
  constructor(panel) {
    this.panel = panel;
    this.context = panel.context;
    this.root = panel.root;
    this.on = panel.on;
    this.head = panel.status.oid;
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
      const field = InputState.new({value:label===revision ? this.selected : "",placeholder:label});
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
    const page = v_flex().size_full().text_size(12).text_color(t.foreground)
      .child(h_flex().p(7).gap(5).items_center()
        .child(button("Git",()=>{p.operations=null; p.stale=true;}))
        .when(!!this.group,e=>e.child(button("Back",back)))
        .child(div().flex_1().truncate().child(this.op || this.group || "Operations")))
      .child(line((this.on || "Local")+" · "+this.root,t.muted))
      .child(line((this.branch || "Detached")+" · "+(this.head?.slice(0,12) || "Unborn"),t.muted))
      ;
    if (this.head!==p.status.oid || this.branch!==p.status.branch)
      body.child(line("HEAD changed. Reopen Operations to use the new revision.",t.ansi3));
    if (!this.op) {
      for(const name of Object.keys(this.group ? groups[this.group] : groups))
        body.child(button(name,()=>this.group ? this.choose(name) : this.group=name).flex_none());
      return page.child(body);
    }
    if(this.op==="Interactive rebase") body.child(line("Order oldest first. Use p1 f2 r3 for pick, fixup and reword. Also e edit, s squash, d drop. List each number once."));
    if(this.op.endsWith(" selection")) body.child(line("Preview without a hunk number first. Signs show the change to apply. For discard and unstage they are reversed."));
    if(this.op.startsWith("Take ")) body.child(line("Overwrites the working file. During rebase ours is the new base. Inspect in Editor before marking resolved."));
    const token=this.result?.token;
    this.inputs.forEach((input,i)=>{
      if(input) body.child(line(groups[this.group][this.op][i],t.muted)).child(C.field(t,input,{place:"dialog"}));
    });
    if(token) body.child(line("Confirm "+this.op+" only after reviewing below. Changes may overwrite files or rewrite history.",t.ansi3));
    body.child(button(this.running?"Running…":token?"Confirm "+this.op:"Preview",cx=>this.submit(cx,token),token?"red":"primary").flex_none());
    for(const text of (this.result?.error || this.result?.text || "").split("\n"))
      body.child(line(text,this.result?.error?t.ansi1:t.foreground));
    return page.child(body);
  }
}
