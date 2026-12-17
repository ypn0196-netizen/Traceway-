export const roomStyles = `
.tc-native.tc-board{container:tc-canvas / inline-size}
.tc-native .tc-heading{display:flex;align-items:center;flex-wrap:wrap;gap:7px;padding:11px 15px}
.tc-native .tc-heading>.tc-row{flex:1 1 auto;justify-content:flex-start;gap:12px}
.tc-native .tc-heading .tc-name{flex:none;max-width:170px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.tc-native .tc-heading .tc-tabs{margin:0}
.tc-native .tc-heading .tc-offline{width:100%}
.tc-native .tc-flow-scroll{padding:0 13px 10px;container:tc-stage / size;min-height:0;overflow-x:hidden}
.tc-native .tc-room{min-height:0;display:flex;flex-direction:column;gap:10px;padding:10px 0 8px}
.tc-native .tc-room-head{padding:0 3px}
.tc-native .tc-room .tc-scope{flex:1;justify-content:flex-start;flex-wrap:nowrap}
.tc-native .tc-room .tc-history{gap:4px;flex:none}
.tc-native .tc-room .tc-history button,.tc-native .tc-room-head .tc-flow-title,.tc-native .tc-room .tc-hint-button{border:0;padding:4px;color:var(--tc-muted);background:none}
.tc-native .tc-room .tc-history button:hover,.tc-native .tc-room-head .tc-flow-title:hover,.tc-native .tc-room .tc-hint-button:hover{background:var(--tc-soft)}
.tc-native .tc-room .tc-scope select{max-width:min(180px,47cqi);border:none;font:inherit;font-size:13px;font-weight:600;color:inherit;background:transparent;padding:2px 1px;cursor:pointer}
.tc-native .tc-room .tc-scope option{background:Canvas;color:CanvasText}
.tc-native .tc-room .tc-scope .tc-state{font-size:11.5px}
.tc-native .tc-room-head .tc-flow-title{color:inherit;font-size:15px;font-weight:600;padding:4px 0 0;max-width:100%;text-align:left;align-items:center;gap:10px}
.tc-native .tc-flow-title span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tc-native .tc-flow-meta{font-size:12px;color:var(--tc-muted);margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tc-native .tc-room-middle{position:relative;min-height:0;isolation:isolate}
.tc-native .tc-room .tc-room-middle .tw-flow-editor{--tw-flow-stage-size:clamp(316px,calc(100cqh - 226px),880px)}
.tc-native .tc-room-compact .tc-room-middle .tw-flow-editor{--tw-flow-stage-size:clamp(145px,calc(100cqh - 164px),380px)}
.tc-native .tc-room-compact .tc-flow-meta{display:none}
.tc-native .tc-room-compact .tc-room-head .tc-flow-title{font-size:13px}
.tc-native .tc-room-compact .tc-room-head .tc-row{gap:4px}
.tc-native .tc-room-compact .tc-room-head .tc-history button{font-size:11.5px;padding:3px}
.tc-native .tc-room-compact .tc-room-middle .tw-flow-toolbar{min-height:36px;padding-block:3px}
.tc-native .tc-room-compact{padding-top:5px}
.tc-native .tc-goal-line{display:flex;margin-top:5px;gap:6px}
.tc-native .tc-goal-input,.tc-native .tc-config textarea{border:1px solid var(--tc-line);padding:6px 9px;border-radius:8px;color:inherit;background:var(--tc-soft);font:inherit;line-height:1.5;flex:1}
.tc-native .tc-config{position:absolute;inset:0;overflow:auto;z-index:9;border-radius:12px;background:Canvas;color:CanvasText;padding:13px 16px;border:1px solid var(--tc-line);box-shadow:0 12px 22px #233d360a}
.tc-native .tc-config label{display:grid;margin:10px 0;font-size:12px;gap:4px}
.tc-native .tc-config textarea{font-size:13px;resize:vertical;min-height:62px}
.tc-native .tc-policy{line-height:1.8}
.tc-native .tc-final section{margin-top:15px}
.tc-native .tc-final .tc-doc{padding-block:5px}
.tc-native .tc-final [role=status]{margin-top:7px;color:var(--tc-green)}
.tc-native .tc-policy>div{padding:5px 0}
.tc-native .tc-routing{border-top:1px solid var(--tc-line)}
.tc-native .tc-routing small{display:block;color:var(--tc-muted);font-size:12px}
.tc-native .tc-room-foot .tc-bottom-caption,.tc-native .tc-room .tc-foot-hints{font-size:12px;flex:1 1 130px;line-height:1.6;color:var(--tc-muted)}
.tc-native .tc-room .tc-foot-hints .tc-hint-button{color:inherit;font-size:12px;font-weight:600;line-height:1.5;padding:0}
.tc-native .tc-room-foot>.tc-row{gap:7px;align-items:center}
.tc-native .tc-room-foot>div[role=alert]{margin:0 0 6px;font-size:12px}
.tc-native .tc-room-foot .tc-main{font-size:13px;line-height:1.6;padding:7px 13px;border-radius:9px}
.tc-native .tc-room button svg{color:inherit}
.tc-native .tc-inline{height:min(530px,54dvh)}
@container tc-canvas (max-width:470px){
  .tc-native .tc-heading{padding:8px 10px;gap:5px}
  .tc-native .tc-heading>.tc-row{gap:5px}
  .tc-native .tc-heading .tc-subtle{display:none}
  .tc-native .tc-heading .tc-tabs button{padding:4px 6px}
  .tc-native .tc-heading .tc-name{max-width:115px}
  .tc-native .tc-flow-scroll{padding-inline:8px}
  .tc-native .tc-room{gap:7px}
  .tc-native .tc-room .tc-scope select{max-width:115px}
  .tc-native .tc-room-foot .tc-main{font-size:12px;padding:6px 9px}
  .tc-native .tc-room-head .tc-flow-title{font-size:14px}
}
`;
