export const flowStyles = `
.tc-native .tw-flow-editor{
  --tw-flow-accent:var(--tc-green);--tw-flow-paper:light-dark(#fff,#202523);
  --tw-flow-ground:light-dark(#f7f9f9,#181d1c);--tw-flow-board-line:light-dark(#d9e1df,#3c4a45);
  --tw-flow-pattern:light-dark(#ccd9d5,#3e4d47);--tw-flow-wire:light-dark(#718781,#9ea9a5);
  --tw-flow-stage-size:clamp(310px,51dvh,548px);--tw-flow-shadow:0 2px 2px #1526220a,0 8px 20px #1526220b;
  position:relative;isolation:isolate;min-width:0;background:var(--tw-flow-paper);
  border:1px solid var(--tw-flow-board-line);border-radius:12px;container:tw-flow / inline-size;
}
.tc-native .tw-flow-editor[data-compact]{--tw-flow-stage-size:clamp(235px,39dvh,353px)}
.tc-native .tw-flow-toolbar{position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:46px;padding:6px 9px 6px 12px;border-bottom:1px solid var(--tw-flow-board-line)}
.tc-native .tw-flow-count,.tc-native .tw-flow-tools{display:flex;align-items:center;gap:7px;white-space:nowrap}
.tc-native .tw-flow-count{gap:4px;font-size:12px;color:var(--tc-muted);letter-spacing:.01em}
.tc-native .tw-flow-picker{max-width:min(126px,41cqw);font:inherit;font-variant-numeric:tabular-nums;color:inherit;background:transparent;border:1px solid transparent;border-radius:6px;padding:3px 1px;cursor:pointer;text-overflow:ellipsis}
.tc-native .tw-flow-picker:hover{background-color:var(--tc-soft);color:CanvasText}
.tc-native .tw-flow-picker:focus-visible{outline:2px solid var(--tc-blue);outline-offset:1px}
.tc-native .tw-flow-picker option{color:CanvasText;background:Canvas}
.tc-native .tw-flow-editor svg{color:inherit;vertical-align:middle}
.tc-native .tw-flow-count>svg{color:var(--tw-flow-accent)}
.tc-native .tw-flow-tools{gap:4px}
.tc-native .tw-flow-icon-button,.tc-native .tw-flow-zoom button{width:30px;height:30px;flex:none;padding:0;line-height:1;border:1px solid transparent;color:var(--tc-muted)}
.tc-native .tw-flow-icon-button:hover,.tc-native .tw-flow-zoom button:hover{color:CanvasText}
.tc-native .tw-flow-add-wrapper{position:relative;margin-right:3px}
.tc-native .tw-flow-add{height:30px;padding:0 8px;gap:4px;font-weight:650;color:var(--tw-flow-accent);border-color:color-mix(in srgb,var(--tw-flow-accent) 22%,transparent);background:color-mix(in srgb,var(--tw-flow-accent) 8%,var(--tw-flow-paper));white-space:nowrap}
.tc-native .tw-flow-add:hover,.tc-native .tw-flow-add[aria-expanded=true]{background:color-mix(in srgb,var(--tw-flow-accent) 14%,var(--tw-flow-paper))}
.tc-native .tw-flow-add-menu{position:absolute;right:0;top:calc(100% + 7px);width:min(224px,77cqw);max-height:min(310px,47vh);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:4px;border:1px solid var(--tw-flow-board-line);border-radius:10px;background:var(--tw-flow-paper);box-shadow:0 8px 30px #101b2733}
.tc-native .tw-flow-add-menu button{display:flex;justify-content:space-between;gap:5px;width:100%;min-height:32px;border:0;text-align:left;padding:5px 8px}
.tc-native .tw-flow-add-menu button[data-flow-add-template=custom]{justify-content:flex-start;color:var(--tw-flow-accent);background:color-mix(in srgb,var(--tw-flow-accent) 6%,transparent);margin-bottom:3px}
.tc-native .tw-flow-add-menu button:focus-visible{outline-offset:-2px}
.tc-native .tw-flow-add-menu small{font-size:10.5px;color:var(--tc-muted);text-align:right}
.tc-native .tw-flow-content{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto;min-width:0}
.tc-native .tw-flow-stage{height:var(--tw-flow-stage-size);min-height:0;min-width:0;position:relative;isolation:isolate;overflow:hidden;background:var(--tw-flow-ground);border-radius:0 0 11px 11px}
.tc-native .tw-flow-content[data-inspecting] .tw-flow-stage{border-radius:0}
.tc-native .tw-flow-board{
  --xy-background-color:transparent;--xy-background-pattern-dots-color:var(--tw-flow-pattern);
  --xy-edge-stroke:var(--tw-flow-wire);--xy-edge-stroke-width:1.55;--xy-edge-stroke-selected:var(--tw-flow-accent);
  --xy-connectionline-stroke:var(--tw-flow-accent);--xy-connectionline-stroke-width:2;
  --xy-handle-background-color:var(--tw-flow-paper);--xy-handle-border-color:var(--tw-flow-wire);
}
.tc-native .tw-flow-grid{color:var(--tw-flow-pattern);pointer-events:none}
.tc-native .tw-flow-card{
  width:100%;height:100%;padding:10px 10px 8px;position:relative;display:grid;grid-template-rows:31px 20px 19px;gap:4px;
  border:1px solid var(--tw-flow-board-line);border-radius:11px;background:var(--tw-flow-paper);box-shadow:var(--tw-flow-shadow);
  color:CanvasText;overflow:visible;line-height:1.2;cursor:grab;user-select:none;
}
.tc-native .tw-flow-card:hover{border-color:var(--tw-flow-wire)}
.tc-native .tw-flow-card[data-selected]{border-color:var(--tw-flow-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--tw-flow-accent) 23%,transparent),var(--tw-flow-shadow)}
.tc-native .tw-flow-board .react-flow__node:focus-visible .tw-flow-card{outline:2px solid var(--tc-blue);outline-offset:3px}
.tc-native .tw-flow-board .react-flow__node.dragging .tw-flow-card{cursor:grabbing;box-shadow:0 8px 24px #10291e29}
.tc-native .tw-flow-card-head{display:flex;align-items:center;gap:7px;min-width:0}
.tc-native .tw-flow-glyph{width:27px;height:27px;display:grid;place-items:center;flex:none;border-radius:7px;color:var(--tw-flow-accent);background:color-mix(in srgb,var(--tw-flow-accent) 12%,var(--tw-flow-paper))}
.tc-native .tw-flow-card[data-write] .tw-flow-glyph,.tc-native .tw-flow-glyph[data-write]{color:var(--tc-blue);background:color-mix(in srgb,var(--tc-blue) 12%,var(--tw-flow-paper))}
.tc-native .tw-flow-identity{display:grid;gap:3px;flex:1;min-width:0}
.tc-native .tw-flow-identity strong,.tc-native .tw-flow-identity>span,.tc-native .tw-flow-card-task,.tc-native .tw-flow-card-model>span,.tc-native .tw-flow-state>span{text-overflow:ellipsis;overflow:hidden;white-space:nowrap;min-width:0}
.tc-native .tw-flow-identity strong{font-size:14px;line-height:1.18;font-weight:700}
.tc-native .tw-flow-identity>span{font-size:10.5px;color:var(--tc-muted)}
.tc-native .tw-flow-state{display:inline-flex;align-items:center;gap:3px;max-width:50%;width:max-content;flex:none;align-self:flex-start;color:var(--tw-state-color,var(--tc-muted));background:color-mix(in srgb,var(--tw-state-color,var(--tc-muted)) 10%,transparent);border-radius:6px;padding:3px 5px;font-size:10px;font-weight:620;line-height:1.1}
.tc-native .tw-flow-card .tw-flow-state{max-width:66px;align-self:center}
.tc-native .tw-flow-state[data-state=busy]{--tw-state-color:var(--tc-blue)}
.tc-native .tw-flow-state[data-state=waiting]{--tw-state-color:var(--tc-muted)}
.tc-native .tw-flow-state[data-state=done]{--tw-state-color:var(--tc-green)}
.tc-native .tw-flow-state[data-state=attention]{--tw-state-color:var(--tc-gold)}
.tc-native .tw-flow-state[data-state=stopped]{--tw-state-color:var(--tc-red)}
.tc-native .tw-flow-state[data-state=busy] svg{animation:tw-flow-spin 1.4s linear infinite}
@keyframes tw-flow-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.tc-native .tw-flow-state[data-state=busy] svg{animation:none}}
.tc-native .tw-flow-card-task{margin:0;align-self:center;font-size:11px;line-height:1.35;color:var(--tc-muted)}
.tc-native .tw-flow-card[data-detail=small]{padding:9px;grid-template-rows:36px 18px 21px;gap:3px}
.tc-native .tw-flow-card[data-detail=small] .tw-flow-glyph{display:none}
.tc-native .tw-flow-card[data-detail=small] .tw-flow-identity strong{font-size:16px}
.tc-native .tw-flow-card[data-detail=small] .tw-flow-state{font-size:12px;max-width:73px}
.tc-native .tw-flow-card[data-detail=small] .tw-flow-identity>span,.tc-native .tw-flow-card[data-detail=small] .tw-flow-card-task{font-size:12px}
.tc-native .tw-flow-card[data-detail=small] .tw-flow-card-model{font-size:12px}
.tc-native .tw-flow-card[data-detail=mini]{display:flex;align-items:center;justify-content:center;padding:6px;border-width:2px;border-radius:16px}
.tc-native .tw-flow-card[data-detail=mini] .tw-flow-card-head{display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:6px;width:100%;height:100%;text-align:center}
.tc-native .tw-flow-card[data-detail=mini] .tw-flow-identity{flex:0 0 auto;display:block}
.tc-native .tw-flow-card[data-detail=mini] .tw-flow-identity strong{display:block;font-size:29px;line-height:1.3}
.tc-native .tw-flow-card[data-detail=mini] .tw-flow-card-task,.tc-native .tw-flow-card[data-detail=mini] .tw-flow-card-foot,.tc-native .tw-flow-card[data-detail=mini] .tw-flow-glyph,.tc-native .tw-flow-card[data-detail=mini] .tw-flow-identity>span{display:none}
.tc-native .tw-flow-card[data-detail=mini] .tw-flow-state{font-size:24px;max-width:88%;padding:2px 7px;border-radius:10px}
.tc-native .tw-flow-card[data-detail=mini] .tw-flow-state svg{width:21px;height:21px}
.tc-native .tw-flow-card[data-detail=mini] .react-flow__handle{width:18px;height:18px;border-width:2px}
.tc-native .tw-flow-card[data-state=busy]{border-color:var(--tc-blue);box-shadow:0 0 0 2px color-mix(in srgb,var(--tc-blue) 15%,transparent)}
.tc-native .tw-flow-card[data-state=done]{border-color:color-mix(in srgb,var(--tc-green) 47%,var(--tw-flow-board-line))}
.tc-native .tw-flow-card[data-state=attention]{border-color:var(--tc-gold)}
.tc-native .tw-flow-card-foot{display:flex;align-items:center;justify-content:space-between;gap:5px;min-width:0}
.tc-native .tw-flow-card-model{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;padding:3px 5px;border-radius:5px;background:var(--tc-soft);font-size:10.5px;font-weight:600;line-height:1;color:CanvasText}
.tc-native .tw-flow-card-model svg{color:var(--tw-flow-accent)}
.tc-native .tw-flow-write{flex:none;color:var(--tc-blue);font-size:9.5px;font-weight:650}
.tc-native .tw-flow-card .react-flow__handle{width:9px;height:9px;border:1.3px solid var(--tw-flow-wire);background:var(--tw-flow-paper);transition:background-color .12s,border-color .12s}
.tc-native .tw-flow-card .react-flow__handle.connectable{cursor:crosshair}
.tc-native .tw-flow-card .react-flow__handle.connectable::after{content:'';position:absolute;inset:-5px;border-radius:50%}
.tc-native .tw-flow-card:hover .react-flow__handle.connectable,.tc-native .tw-flow-card[data-selected] .react-flow__handle{border-color:var(--tw-flow-accent);background:var(--tw-flow-paper)}
.tc-native .tw-flow-card .react-flow__handle.valid,.tc-native .tw-flow-card .react-flow__handle:hover{background:var(--tw-flow-accent);border-color:var(--tw-flow-accent)}
.tc-native .tw-flow-edge-active{--xy-edge-stroke:var(--tw-flow-accent);--xy-edge-stroke-width:2.1}
.tc-native .tw-flow-edge-delivered{--xy-edge-stroke:var(--tc-green)}
.tc-native .tw-flow-zoom{position:absolute;z-index:5;right:11px;bottom:11px;display:flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--tw-flow-board-line);border-radius:9px;background:var(--tw-flow-paper);box-shadow:var(--tw-flow-shadow);font-size:10.5px;font-variant-numeric:tabular-nums;color:var(--tc-muted)}
.tc-native .tw-flow-zoom button{width:25px;height:25px;border-radius:6px}
.tc-native .tw-flow-zoom span{flex:none;min-width:31px;text-align:center}
.tc-native .tw-flow-inspector{display:flex;flex-direction:column;min-width:0;max-height:min(352px,60dvh);border-top:1px solid var(--tw-flow-board-line);border-radius:0 0 11px 11px;background:var(--tw-flow-paper);line-height:1.45}
.tc-native .tw-flow-inspector:focus{outline:0}
.tc-native .tw-flow-inspector:focus-visible .tw-flow-inspector-head{box-shadow:inset 3px 0 var(--tw-flow-accent)}
.tc-native .tw-flow-inspector-head{display:flex;align-items:center;gap:7px;flex:none;padding:9px 8px 9px 11px;border-bottom:1px solid var(--tw-flow-board-line)}
.tc-native .tw-flow-inspector-head .tw-flow-identity :is(strong,span),.tc-native .tw-flow-inspector-status .tw-flow-state>span{white-space:normal;overflow-wrap:anywhere}
.tc-native .tw-flow-inspector-status .tw-flow-state{max-width:100%}
.tc-native .tw-flow-inspector-body{display:grid;align-content:start;gap:10px;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:10px 11px 12px;font-size:12px}
.tc-native .tw-flow-inspector-body>label{display:grid;gap:4px;font-weight:610}
.tc-native .tw-flow-inspector :is(input:not([type=checkbox]),select,textarea){width:100%;min-height:29px;padding:4px 6px;font:inherit;font-weight:400;color:CanvasText;background:var(--tw-flow-paper);border:1px solid var(--tw-flow-board-line);border-radius:6px;box-shadow:none}
.tc-native .tw-flow-inspector textarea{min-height:55px;resize:vertical;line-height:1.45}
.tc-native .tw-flow-inspector :is(input,select,textarea):focus-visible{outline:2px solid var(--tc-blue);outline-offset:1px}
.tc-native .tw-flow-model-reason,.tc-native .tw-flow-waiting{display:flex;align-items:flex-start;gap:6px;padding:7px;border-radius:7px;background:var(--tc-soft);color:var(--tc-muted);font-size:11px;overflow-wrap:anywhere}
.tc-native .tw-flow-model-reason strong{display:block;color:CanvasText}
.tc-native .tw-flow-model-reason svg{color:var(--tw-flow-accent);margin-top:1px}
.tc-native .tw-flow-waiting{background:color-mix(in srgb,var(--tc-gold) 9%,transparent);color:var(--tc-gold);white-space:pre-wrap}
.tc-native .tw-flow-dependencies{display:grid;gap:1px;max-width:100%;min-inline-size:0;padding:5px 6px;border:1px solid var(--tw-flow-board-line);margin:0;border-radius:7px}
.tc-native .tw-flow-dependencies legend{padding:0 4px;font-size:11px;font-weight:610}
.tc-native .tw-flow-dependency-option{display:flex;align-items:center;gap:5px;padding:3px 2px;cursor:pointer;overflow-wrap:anywhere}
.tc-native .tw-flow-dependency-option:hover{background:var(--tc-soft)}
.tc-native .tw-flow-dependency-option:has(input:disabled){opacity:.55;cursor:default}
.tc-native .tw-flow-dependency-option input{margin:0 2px;accent-color:var(--tw-flow-accent);width:13px;height:13px;flex:none}
.tc-native .tw-flow-danger{justify-self:start;color:var(--tc-red)}
.tc-native .tw-flow-danger:enabled:hover{background:color-mix(in srgb,var(--tc-red) 9%,transparent)}
.tc-native .tw-flow-fact{display:grid;gap:3px;overflow-wrap:anywhere;white-space:pre-wrap}
.tc-native .tw-flow-fact strong,.tc-native .tw-flow-result strong{font-size:11px;color:var(--tc-muted)}
.tc-native .tw-flow-result{display:grid;gap:5px;border-left:2px solid var(--tw-flow-accent);padding:4px 0 4px 8px;white-space:pre-wrap;user-select:text;overflow-wrap:anywhere}
.tc-native .tw-flow-result ul{margin:0;padding-left:14px;font-family:Consolas,monospace;font-size:11px}
.tc-native .tw-flow-muted{color:var(--tc-muted);font-size:11px;margin:0}
.tc-native .tw-flow-edge-names{display:flex;align-items:center;gap:6px;color:CanvasText}
.tc-native .tw-flow-edge-names svg{color:var(--tw-flow-accent)}
.tc-native .tw-flow-notice{position:absolute;z-index:8;left:8px;bottom:11px;max-width:calc(100% - 130px);padding:4px 7px;color:var(--tc-gold);background:var(--tw-flow-paper);border:1px solid var(--tw-flow-board-line);border-radius:7px;font-size:11px}
@container tw-flow (max-width:249px){
  .tc-native .tw-flow-toolbar{padding-inline:6px}
  .tc-native .tw-flow-tools{gap:2px;flex:none}
  .tc-native .tw-flow-add-wrapper{position:static;margin-right:1px}
  .tc-native .tw-flow-add{width:30px;padding:0}
  .tc-native .tw-flow-add>span,.tc-native .tw-flow-add>svg:last-child{display:none}
  .tc-native .tw-flow-add-menu{right:6px;top:calc(100% + 1px);width:min(224px,calc(100cqw - 12px))}
}
@container tw-flow (min-width:565px){
  .tc-native .tw-flow-content[data-inspecting]{grid-template-columns:minmax(0,1fr) minmax(201px,35%)}
  .tc-native .tw-flow-content[data-inspecting] .tw-flow-stage{border-radius:0 0 0 11px}
  .tc-native .tw-flow-inspector{height:var(--tw-flow-stage-size);max-height:none;border-top:0;border-left:1px solid var(--tw-flow-board-line);border-radius:0 0 11px 0}
}
`;
