import {useEffect,useRef,useState} from 'react';
import {ClipboardCopy,Download,FileText,Folder,RefreshCw,RotateCcw,SquareArrowUpRight,TriangleAlert} from 'lucide-react';
import type {Report,EvidenceFile} from '../shared/engineering';
import {copy,readable,type Feedback} from './common';
import {ToDsh} from './native';
import type {ProjectTools} from './ai-compose';

export const fileUrl=(project:string,run:string,name:string)=>'./api/engineering/file?'+new URLSearchParams({project,id:run,name});
function renderSize(size:number){
  if(size<1024)return size+' B';
  if(size<1048576)return Math.ceil(size/1024)+' KB';
  return (size/1048576).toFixed(1)+' MB';
}
function snippet(name:string, content:string){
  if(!/\.(diff|patch)$/.test(name))return <pre className="en-output">{content}</pre>;
  return <pre className="en-output en-patch" aria-label="只读差异">{content.split('\n').slice(0,1200).map((line,i)=>
  <span key={i} className={/^(?:\+\+\+ |--- |diff --git |@@)/.test(line)?'marker':line.startsWith('+')?'add':line.startsWith('-')?'remove':''}>{line+'\n'}</span>)}</pre>;
}
export function FilePreview({project,id,file,toast,open=false}:{project:string;id:string;file:EvidenceFile;toast:Feedback;open?:boolean}){
  const [shown,toggle]=useState(open),[text,set]=useState(''),[error,fail]=useState(''),[nonce,retry]=useState(0);
  const url=fileUrl(project,id,file.name),reverse=/反向|撤销|回退|回滚|reverse|undo/i.test(file.label+' '+file.name);
  useEffect(()=>{
    if(!shown||file.bytes>1200000||text)return;
    const abort=new AbortController();
    fail('');
    void fetch(url,{signal:abort.signal,cache:'no-store'}).then(async res=>{
      if(!res.ok)throw Error('附件已不可用，请重新运行或检查本机结果目录。');
      const value=await res.text();
      if(!abort.signal.aborted)set(value||'文件为空。');
    }).catch(e=>{if(!abort.signal.aborted)fail(readable(e))});
    return()=>abort.abort();
  },[url,shown,text,nonce]);
  return <div className="en-attachment">
    <div className="en-attachment-line"><button className="en-flat" key={file.name} aria-expanded={shown} onClick={()=>toggle(v=>!v)} title={file.name}>
      <FileText/><span>{file.label}</span><small>{renderSize(file.bytes)}</small><span>{shown?'收起':'预览'}</span>
    </button><a title={'下载 '+file.name} aria-label={'下载 '+file.name} href={url+'&download=1'} download={file.name}><Download size={14}/></a></div>
    {shown&&<>
      {reverse&&<div className="en-info warn"><TriangleAlert/><span>反向补丁仅供核对，未改动项目文件。应用前请确认文件没有后续编辑。</span></div>}
      {file.bytes>1200000?<p className="en-empty">文件较大，请下载后查看。</p>:error?<div className="en-inline-error" role="alert">{error}<button onClick={()=>retry(n=>n+1)}><RefreshCw/>重试</button></div>:!text?<p role="status">正在读取附件…</p>:<>
        {snippet(file.name,text.slice(0,52000))}
        {text.length>52000||text.split('\n').length>1200?<small>仅预览内容开头，完整记录可下载。</small>:null}
        <button className="en-flat" onClick={()=>void copy(text,toast,'已复制附件内容')}><ClipboardCopy/>复制附件内容</button>
      </>}
    </>}
  </div>;
}
export function Outputs({project,run,toast,zoom}:{project:string;run:Report&{directory:string};toast:Feedback;zoom:(src:string)=>void}){
 const available=run.files;
 if(!available.length)return null;
 const screenshots=available.filter(v=>v.kind==='png');
 const previews=available.filter(f=>f.kind==='text').sort((a,b)=>Number(b.name==='changes.diff')-Number(a.name==='changes.diff'));
 const others=available.filter(f=>f.kind==='file');
 return <section className="en-outputs">
 <h3>本机输出 <small>{available.length} 项</small></h3>
 {screenshots.length>0&&<div className="en-gallery">{screenshots.map(f=>{const url=fileUrl(project,run.id,f.name);return <div key={f.name}><button onClick={()=>zoom(url)}><img src={url} alt={f.label}/><small>{f.label}</small></button><a href={url+'&download=1'} download={f.name}><Download size={14}/>保存截图</a></div>})}</div>}
 {previews.map(file=><FilePreview key={run.id+file.name} project={project} id={run.id} file={file} toast={toast} open={file.name==='changes.diff'}/>)}
 {others.length>0&&<div className="en-pills">{others.map(f=><a key={f.name} href={fileUrl(project,run.id,f.name)+'&download=1'} download={f.name} title={f.name}><Download size={14}/>{f.label} · {renderSize(f.bytes)}</a>)}</div>}
 <button className="en-flat en-location" title={run.directory} onClick={()=>void copy(run.directory,toast,'已复制文件夹路径')}><Folder/>复制结果目录</button>
 </section>;
}
function read(key:string){
  try {return sessionStorage.getItem(key)} catch {return null}
}
function preserve(key:string,text:string|undefined){
  try {
    if(text===undefined)sessionStorage.removeItem(key);
    else sessionStorage.setItem(key,text);
    return true;
  }catch{return false}
}
export function ChatDraft({run,dock,project,session,toast,compose}:{run:Report;dock:boolean;project:string;session:string;toast:Feedback;compose:ProjectTools['compose']}){
 const key=['traceway:edited',project,encodeURIComponent(session),run.id].join(':');
 const original=run.draft||'';
 const [draft,edit]=useState(()=>read(key)??original);
 const [persisted,save]=useState(true), [pending,request]=useState(false);
 const area=useRef<HTMLTextAreaElement>(null);
 const own=!!session&&(run.originSession||run.session)===session;
 const canInsert=dock&&own;
 const length=draft.trim().length;
 const blocked=!length||length>7000;
 function revise(value:string){
   edit(value);
   save(preserve(key,value===original?undefined:value));
 }
 useEffect(()=>{
   if(!pending)return;
   function response(e:MessageEvent){
    if(e.source!==window.parent||e.origin!==location.origin||e.data?.session!==session||e.data?.type!=='traceway:insert-error')return;
    request(false);toast('当前会话暂不可编辑。已保留草稿，请复制内容。','error');
   }
   window.addEventListener('message',response);
   const timer=setTimeout(()=>{request(false);toast('尚未收到输入框确认，请先核对原草稿。','error')},5500);
   return()=>{window.removeEventListener('message',response);clearTimeout(timer)};
 },[pending,session]);
 function insert(){
  if(!canInsert||blocked||pending||window.parent===window)return;
  request(true);window.parent.postMessage({type:'traceway:insert',text:draft,session},location.origin);
 }
 return <section className="en-compose-result">
   <div className="en-draft-head"><h3>带回聊天</h3><small>{canInsert?'保留已有草稿，插入后由你发送':dock?'来源与当前会话不同，可先复制核对':'核对内容与目标会话后再交接'}</small></div>
   <textarea ref={area} className="en-draft" aria-label="可编辑的回填草稿" rows={5} value={draft} onChange={e=>revise(e.target.value)}/>
   <div className="en-draft-info"><span role="status">{length>7000?'超出输入上限，请精简到 7000 字符内。':draft===original?'':persisted?'已保留修改 · 当前窗口有效':'暂时无法保留本次修改，请先复制。'}</span><span>{length} / 7000</span>
   {draft!==original&&<button className="en-flat" onClick={()=>{revise(original);area.current?.focus()}}><RotateCcw/>恢复原稿</button>}</div>
   <div className="en-submit">
    {canInsert?<button className="primary" disabled={blocked||pending} onClick={insert}><SquareArrowUpRight/>{pending?'正在插入…':'插入当前草稿'}</button>:!dock&&<ToDsh title={run.title} text={draft} source="寻迹工程台" target={session}/>}
    <button disabled={!length} onClick={()=>void copy(draft,toast,'已复制结果')}><ClipboardCopy/>复制</button>
    {run.tool!=='prompt'&&<button disabled={!length} onClick={()=>compose({goal:'请核实「'+run.title+'」结果并给出下一步',discussion:draft.slice(0,5500),strategy:'ask'})}>交给协作任务</button>}
   </div>
 </section>;
}
