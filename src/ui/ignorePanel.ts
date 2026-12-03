import * as crypto from "crypto";
import * as vscode from "vscode";
import { ConnectionManager } from "../connection/manager";
import { ServerConfig } from "../config/config";
import { PRESETS, saveServerIgnore, uniq } from "../remote/ignoreHelper";
import { joinRemote, normalizeRemoteDir, remoteToRel, Session } from "../remote/session";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * 모달 형식 웹뷰에서 "실제 서버 디렉터리 트리"를 탐색하며 체크박스로
 * 다운로드 제외 항목을 고른다. 하위 폴더는 펼칠 때 원격에서 lazy 로드.
 */
export class IgnorePanel {
  private panel?: vscode.WebviewPanel;
  private server?: ServerConfig;
  private currentSet = new Set<string>();

  constructor(
    private readonly connections: ConnectionManager,
    private readonly session: Session,
    private readonly onSaved: () => void
  ) {}

  async show(): Promise<void> {
    const server = await this.session.getActiveServer();
    if (!server) {
      vscode.window.showErrorMessage("활성 서버가 없습니다.");
      return;
    }
    this.server = server;
    this.currentSet = new Set(uniq(server.ignore ?? []));

    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "idcDeployIgnore",
        "제외 항목 선택",
        { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
        { enableScripts: true, retainContextWhenHidden: true }
      );
      this.panel.iconPath = new vscode.ThemeIcon("exclude");
      this.panel.onDidDispose(() => (this.panel = undefined));
      this.panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg));
    }
    this.panel.webview.html = this.html(server);
    this.panel.reveal(vscode.ViewColumn.Active);
  }

  private async onMessage(msg: {
    type?: string;
    reqId?: string;
    remotePath?: string;
    patterns?: string[];
  }): Promise<void> {
    const server = this.server;
    if (!server || !this.panel) {
      return;
    }
    if (msg.type === "expand" && msg.remotePath) {
      let items: Array<{ name: string; isDir: boolean; size: number; remotePath: string; rel: string }> = [];
      try {
        const entries = await this.connections.run(server, (c) => c.list(msg.remotePath!));
        items = entries
          .filter((e) => e.name !== "." && e.name !== "..")
          .sort((a, b) =>
            a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : a.name.localeCompare(b.name)
          )
          .map((e) => {
            const rp = joinRemote(msg.remotePath!, e.name);
            return { name: e.name, isDir: e.isDirectory, size: e.size, remotePath: rp, rel: remoteToRel(rp, server) };
          });
      } catch (e) {
        void this.panel.webview.postMessage({ type: "error", reqId: msg.reqId, message: (e as Error).message });
        return;
      }
      void this.panel.webview.postMessage({ type: "children", reqId: msg.reqId, items });
    } else if (msg.type === "save" && Array.isArray(msg.patterns)) {
      const ok = await saveServerIgnore(server, msg.patterns);
      if (ok) {
        vscode.window.showInformationMessage(
          `${server.name}: 제외 패턴 ${uniq(msg.patterns).length}개 저장.`
        );
        this.onSaved();
        this.panel.dispose();
      }
    } else if (msg.type === "cancel") {
      this.panel.dispose();
    }
  }

  private html(server: ServerConfig): string {
    const nonce = crypto.randomBytes(16).toString("hex");
    const root = normalizeRemoteDir(server.remotePath);
    const current = [...this.currentSet];
    // 프리셋에 없는 현재 glob 패턴들 (예: logs/**) — 별도 목록으로 보존/편집
    const others = current.filter((p) => !PRESETS.includes(p) && /[*]/.test(p));

    const data = JSON.stringify({ root, current, presets: PRESETS, others });

    return `<!DOCTYPE html>
<html lang="ko"><head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); margin:0;
    min-height: 100vh; display:flex; align-items:flex-start; justify-content:center;
    background: rgba(0,0,0,.42); padding: 28px 16px 40px; font-size: 13px; }
  .modal { width: 100%; max-width: 660px; background: var(--vscode-editorWidget-background, var(--vscode-editor-background));
    border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.35)); border-radius: 12px;
    box-shadow: 0 24px 70px rgba(0,0,0,.5); display:flex; flex-direction:column; max-height: calc(100vh - 68px); overflow:hidden; }
  .hd { padding: 16px 20px 12px; border-bottom: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25)); }
  .hd h1 { font-size: 16px; margin: 0 0 3px; }
  .hd .sub { color: var(--vscode-descriptionForeground); font-size: 12px; }
  .hd .sub code { font-family: var(--vscode-editor-font-family, monospace); }
  .bd { padding: 8px 12px 12px; overflow-y: auto; }
  .sec { font-size: 11px; text-transform: uppercase; letter-spacing:.06em; color: var(--vscode-descriptionForeground);
    margin: 14px 8px 6px; font-weight: 650; }
  ul { list-style: none; margin: 0; padding: 0; }
  ul.children { padding-left: 18px; }
  .row { display:flex; align-items:center; gap:8px; padding:4px 8px; border-radius:6px; }
  .row:hover { background: var(--vscode-list-hoverBackground); }
  .tw { width: 26px; height: 26px; flex:none; display:inline-grid; place-items:center; border-radius:6px;
        color: var(--vscode-descriptionForeground); font-size: 14px; user-select:none; }
  .tw.tog { cursor:pointer; border:1px solid var(--vscode-widget-border, rgba(128,128,128,.4));
        background: var(--vscode-editorWidget-background, var(--vscode-editor-background)); }
  .tw.tog:hover { background: var(--vscode-list-hoverBackground); color: var(--vscode-foreground); border-color: var(--vscode-textLink-foreground); }
  .tw .chev { display:block; line-height:0; transition: transform .12s ease; }
  .tw.open .chev { transform: rotate(90deg); }
  .row input { width:15px; height:15px; accent-color: var(--vscode-textLink-foreground); }
  .ic { width:18px; text-align:center; }
  .nm { flex:1; cursor: default; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .sz { color: var(--vscode-descriptionForeground); font-size:11px; font-family: monospace; }
  .mono { font-family: var(--vscode-editor-font-family, monospace); font-size:12.5px; }
  .empty,.loading { color: var(--vscode-descriptionForeground); font-size:12px; padding:4px 10px; }
  .box { border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25)); border-radius: 8px; padding: 4px; }
  .presetgrid { display:grid; grid-template-columns:1fr 1fr; gap:0; }
  .addrow { display:flex; gap:8px; margin: 8px; }
  .addrow input[type=text]{ flex:1; padding:6px 9px; border-radius:6px; font-size:12.5px;
    background: var(--vscode-input-background); color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, rgba(128,128,128,.4))); }
  button { font-family:inherit; font-size:12.5px; cursor:pointer; border:none; border-radius:6px; padding:7px 14px;
    background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.sec2 { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .ft { padding: 12px 20px; border-top: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25));
    display:flex; align-items:center; gap:10px; }
  .ft .info { color: var(--vscode-descriptionForeground); font-size:12px; margin-right:auto; }
  .hint { color: var(--vscode-descriptionForeground); font-size:11.5px; margin: 4px 8px 0; }
</style></head>
<body>
<div class="modal">
  <div class="hd">
    <h1>다운로드 제외 항목 선택</h1>
    <div class="sub">서버 <b>${escapeHtml(server.name)}</b> · <code>${escapeHtml(server.remotePath)}</code> — 체크한 항목은 트리·다운로드·업로드에서 제외됩니다.</div>
  </div>
  <div class="bd">
    <div class="sec">서버 디렉터리 (폴더를 눌러 펼치기)</div>
    <div class="box"><ul id="tree"><li class="loading">불러오는 중…</li></ul></div>

    <div class="sec">자주 쓰는 패턴</div>
    <div class="box"><ul id="presets" class="presetgrid"></ul></div>

    <div class="sec">기타 현재 패턴 · 직접 추가</div>
    <div class="box"><ul id="others"></ul></div>
    <div class="addrow">
      <input type="text" id="customInput" placeholder="예: *.tmp 또는 backup/**" />
      <button class="sec2" id="addBtn">추가</button>
    </div>
    <div class="hint">폴더 체크 = 그 폴더와 하위 전체 제외 · 패턴: 이름 · <code>*.확장자</code> · <code>폴더/**</code></div>
  </div>
  <div class="ft">
    <span class="info" id="info"></span>
    <button class="sec2" id="cancelBtn">취소</button>
    <button id="saveBtn">저장</button>
  </div>
</div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const D = ${data};
  const keep = new Set(D.current);            // 저장될 패턴 집합
  const pending = {};                         // reqId -> ul
  let seq = 0;
  const $ = (id) => document.getElementById(id);
  function fmt(n){ return n<1024?n+" B":n<1048576?(n/1024).toFixed(1)+" KB":(n/1048576).toFixed(1)+" MB"; }
  function updateInfo(){ $("info").textContent = keep.size + "개 제외 선택됨"; }
  function syncValue(v){ document.querySelectorAll('input.pat').forEach(c=>{ if(c.value===v) c.checked=keep.has(v); }); }

  document.addEventListener('change', function(e){
    var t=e.target; if(!t.classList || !t.classList.contains('pat')) return;
    var v=t.value; if(t.checked) keep.add(v); else keep.delete(v);
    syncValue(v); updateInfo();
  });

  function mkCheckbox(value){
    var cb=document.createElement('input'); cb.type='checkbox'; cb.className='pat'; cb.value=value; cb.checked=keep.has(value);
    return cb;
  }

  // ----- 서버 디렉터리 트리 -----
  function makeRow(item, container){
    var li=document.createElement('li');
    var row=document.createElement('div'); row.className='row';
    var tw=document.createElement('span'); tw.className='tw';
    if(item.isDir){ tw.classList.add('tog'); tw.innerHTML='<svg class="chev" viewBox="0 0 24 24" width="20" height="20"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }
    var cb=mkCheckbox(item.rel);
    var ic=document.createElement('span'); ic.className='ic'; ic.textContent=item.isDir?'📁':'📄';
    var nm=document.createElement('span'); nm.className='nm'; nm.textContent=item.name; nm.title=item.rel;
    row.appendChild(tw); row.appendChild(cb); row.appendChild(ic); row.appendChild(nm);
    if(!item.isDir){ var sz=document.createElement('span'); sz.className='sz'; sz.textContent=fmt(item.size||0); row.appendChild(sz); }
    li.appendChild(row);
    if(item.isDir){
      var childUl=document.createElement('ul'); childUl.className='children'; childUl.style.display='none';
      li.appendChild(childUl);
      var loaded=false, open=false;
      var toggle=function(){
        if(!loaded){ loaded=true; var id='u'+(seq++); childUl.id=id; pending[id]=childUl;
          childUl.innerHTML='<li class="loading">불러오는 중…</li>';
          vscode.postMessage({type:'expand', reqId:id, remotePath:item.remotePath}); }
        open=!open; childUl.style.display=open?'block':'none'; tw.classList.toggle('open', open);
      };
      tw.style.cursor='pointer'; ic.style.cursor='pointer'; nm.style.cursor='pointer';
      tw.addEventListener('click',toggle); ic.addEventListener('click',toggle); nm.addEventListener('click',toggle);
    }
    container.appendChild(li);
  }

  window.addEventListener('message', function(e){
    var m=e.data;
    if(m.type==='children'){
      var ul=pending[m.reqId]; if(!ul) return;
      ul.innerHTML='';
      if(!m.items || m.items.length===0){ ul.innerHTML='<li class="empty">비어 있음</li>'; }
      else { m.items.forEach(function(it){ makeRow(it, ul); }); }
      delete pending[m.reqId];
    } else if(m.type==='error'){
      var ul2=pending[m.reqId]; if(ul2){ ul2.innerHTML='<li class="empty">불러오기 실패: '+m.message+'</li>'; delete pending[m.reqId]; }
    }
  });

  // ----- 프리셋 -----
  D.presets.forEach(function(p){
    var li=document.createElement('li'); var row=document.createElement('div'); row.className='row';
    var cb=mkCheckbox(p); var nm=document.createElement('span'); nm.className='nm mono'; nm.textContent=p;
    row.appendChild(cb); row.appendChild(nm); li.appendChild(row); $("presets").appendChild(li);
  });

  // ----- 기타 현재 패턴 + 직접 추가 -----
  function addOther(p, checked){
    p=(p||'').trim(); if(!p) return;
    if(Array.from($("others").querySelectorAll('input.pat')).some(function(c){return c.value===p;})){ return; }
    var li=document.createElement('li'); var row=document.createElement('div'); row.className='row';
    if(checked!==false) keep.add(p);
    var cb=mkCheckbox(p); var nm=document.createElement('span'); nm.className='nm mono'; nm.textContent=p;
    row.appendChild(cb); row.appendChild(nm); li.appendChild(row); $("others").appendChild(li);
  }
  D.others.forEach(function(p){ addOther(p, true); });
  if(D.others.length===0){ /* placeholder */ }

  $("addBtn").addEventListener('click', function(){ var i=$("customInput"); i.value.split(',').forEach(function(v){ addOther(v, true); }); i.value=''; updateInfo(); });
  $("customInput").addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); $("addBtn").click(); } });
  $("saveBtn").addEventListener('click', function(){ vscode.postMessage({type:'save', patterns: Array.from(keep)}); });
  $("cancelBtn").addEventListener('click', function(){ vscode.postMessage({type:'cancel'}); });

  // 루트 로드
  pending['root'] = $("tree");
  vscode.postMessage({type:'expand', reqId:'root', remotePath: D.root});
  updateInfo();
</script>
</body></html>`;
  }
}
