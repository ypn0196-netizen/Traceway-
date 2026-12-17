// Theme and spacing are local to the two native slot components.
export const canvasStyles = `
.tc-native{--tc-line:color-mix(in srgb,currentColor 13%,transparent);--tc-soft:color-mix(in srgb,currentColor 5%,transparent);--tc-green:light-dark(#087464,#72d6be);--tc-blue:light-dark(#2863c5,#91b6ff);--tc-gold:light-dark(#98560d,#f1b766);--tc-red:light-dark(#a33d38,#fa9c96);--tc-muted:color-mix(in srgb,currentColor 70%,transparent);box-sizing:border-box;min-width:0;line-height:1.6;font-size:13px;color:inherit;text-align:left;overflow-wrap:anywhere;white-space:normal}
.tc-native *{box-sizing:border-box;min-width:0}
.tc-native button{font:inherit;line-height:1.5;font-size:12px;color:inherit;background:transparent;cursor:pointer;border:1px solid var(--tc-line);border-radius:8px;display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:5px 9px;white-space:normal;text-align:left}
.tc-native button:hover,.tc-native summary:hover{background:var(--tc-soft)}
.tc-native button:disabled{cursor:default;opacity:.58}
.tc-native button:focus-visible,.tc-native summary:focus-visible{outline:2px solid var(--tc-blue);outline-offset:2px}
.tc-native svg{flex:none;color:var(--tc-green)}
.tc-native .tc-row,.tc-native .tc-file,.tc-native .tc-actions,.tc-native .tc-name,.tc-native .tc-tabs,.tc-native .tc-advice{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.tc-native .tc-row,.tc-native .tc-file{justify-content:space-between}
.tc-native .tc-caption,.tc-native .tc-subtle,.tc-native .tc-meta,.tc-native .tc-state,.tc-native .tc-detail{font-size:12px;color:var(--tc-muted)}
.tc-native .tc-detail{line-height:1.7;margin-top:3px;white-space:pre-wrap}
.tc-native .tc-state{font-weight:500}
.tc-native [data-state="busy"]{--tc-state:var(--tc-blue)}
.tc-native [data-state="attention"]{--tc-state:var(--tc-gold)}
.tc-native [data-state="done"]{--tc-state:var(--tc-green)}
.tc-native [data-state] .tc-state,.tc-native .tc-state[data-state]{color:var(--tc-state,var(--tc-muted))}
.tc-native .tc-name{font-weight:600;flex:1;flex-wrap:nowrap}
.tc-native strong,.tc-native .tc-title{font-weight:600}
.tc-native .tc-title{font-size:15px;line-height:1.6;margin:4px 0}
.tc-board{width:100%;height:100%;min-height:0;display:flex;flex-direction:column;isolation:isolate;overflow:hidden}
.tc-native .tc-heading{flex:none;border-bottom:1px solid var(--tc-line);padding:14px 16px 10px}
.tc-native .tc-tabs{margin-top:10px;gap:5px}
.tc-native .tc-tabs button{padding:4px 10px;border:0}
.tc-native .tc-tabs button[aria-pressed=true]{font-weight:600;color:var(--tc-green);background:color-mix(in srgb,var(--tc-green) 11%,transparent)}
.tc-native .tc-scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:0 16px 16px}
.tc-native .tc-scroll>.tc-meta:first-child{margin-top:18px}
.tc-native .tc-work{padding:16px 0;border-bottom:1px solid var(--tc-line)}
.tc-native .tc-work:last-child{border-bottom:0}
.tc-native .tc-empty{display:flex;flex-direction:column;gap:7px;align-items:flex-start;padding:24px 4px;max-width:38em}
.tc-native .tc-empty>svg{width:24px;height:24px;margin-bottom:5px}
.tc-native .tc-empty strong{font-size:15px}
.tc-native .tc-empty div,.tc-native .tc-empty p{font-size:13px;line-height:1.8;color:var(--tc-muted)}
.tc-native .tc-empty p{margin:8px 0 0}
.tc-native .tc-count{font-size:12px;color:var(--tc-green);margin-top:9px;font-variant-numeric:tabular-nums}
.tc-native .tc-actor{display:grid;grid-template-columns:18px minmax(0,1fr);gap:9px;padding-top:13px}
.tc-native .tc-dot{position:relative;display:flex;align-items:center;align-self:start;justify-content:center;margin-top:2px;height:17px;width:17px;border-radius:50%;font-size:12px;line-height:1;color:var(--tc-state,var(--tc-muted));background:color-mix(in srgb,currentColor 11%,transparent)}
.tc-native [data-state=busy] .tc-dot:after{content:"";width:8px;height:8px;border-radius:50%;border:1.8px solid currentColor;border-right-color:transparent;animation:tc-spinner 1.4s linear infinite}
.tc-native [data-state=waiting] .tc-dot:after,.tc-native [data-state=ready] .tc-dot:after{content:"";width:5px;height:5px;border-radius:50%;border:1.5px solid currentColor}
@keyframes tc-spinner{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.tc-native [data-state=busy] .tc-dot:after{animation:none}}
.tc-native .tc-duty{font-size:13px;line-height:1.6;margin-top:2px}
.tc-native .tc-question,.tc-native .tc-offline{color:var(--tc-gold);font-size:12px;margin-top:5px}
.tc-native .tc-summary{font-size:12px;line-height:1.7;margin-top:13px;padding:4px 0 4px 10px;border-left:2px solid var(--tc-green)}
.tc-native .tc-actor-body>.tc-subtle{margin-top:3px;font-size:11.5px}
.tc-native .tc-path,.tc-native .tc-file{font-family:Consolas,monospace;font-size:12px;overflow-wrap:anywhere;margin-top:5px}
.tc-native .tc-file small{font-size:12px;color:var(--tc-green)}
.tc-native .tc-end,.tc-native .tc-actions{margin-top:10px;font-size:12px}
.tc-native .tc-end .tc-row{margin-top:6px;justify-content:flex-start}
.tc-native .tc-end .tc-quiet{color:var(--tc-red);border-color:transparent;padding:4px 0}
.tc-native button.tc-negative{color:var(--tc-red)}
.tc-native button.tc-main{background:var(--tc-green);color:light-dark(white,#112b22);border-color:transparent;font-weight:550}
.tc-native button.tc-main:enabled:hover{filter:brightness(1.08)}
.tc-native .tc-group{margin-top:12px}
.tc-native summary{cursor:pointer;padding:4px 0;font-size:13px}
.tc-native summary span{font-size:11px;color:var(--tc-muted);float:right;margin:2px 0 2px 7px}
.tc-native .tc-older{padding:9px 0}
.tc-native .tc-doc{font-size:14px;line-height:1.85;white-space:pre-wrap;padding:12px 0;user-select:text}
.tc-native .tc-doc strong{display:block;font-size:15px;margin:8px 0 4px}
.tc-native .tc-actions+.tc-meta{margin-top:9px}
.tc-native [role=alert]{font-size:12px;color:var(--tc-red);margin:5px 0}
.tc-dock{min-height:1px;flex:0 0 auto;width:100%}
.tc-native .tc-line,.tc-native .tc-advice{width:100%;color:inherit;display:flex;gap:7px;font-size:12px;align-items:center;justify-content:flex-start;background:var(--tc-soft);border:0;border-radius:10px;padding:7px 11px;margin:4px 0;white-space:normal}
.tc-native .tc-line span:first-of-type,.tc-native .tc-advice span{flex:1;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tc-native .tc-advice{background:color-mix(in srgb,var(--tc-green) 7%,transparent)}
.tc-native .tc-advice button{padding:2px 5px;color:var(--tc-green);border:0}
.tc-native .tc-inline{height:min(350px,38dvh);min-height:135px;border:1px solid var(--tc-line);border-radius:13px;margin:4px 0;background:Canvas;color:CanvasText}
.tc-native .tc-inline .tc-heading{padding:8px 12px;display:flex;flex-wrap:wrap;align-items:center;gap:6px;justify-content:space-between}
.tc-native .tc-inline .tc-tabs{margin:0;gap:2px}
.tc-native .tc-inline .tc-tabs button{padding:4px 8px}
.tc-native .tc-inline .tc-name{flex:none}
@media(max-width:480px){.tc-native .tc-inline .tc-heading{padding:6px 10px}.tc-native .tc-inline .tc-scroll{padding-inline:12px}.tc-native .tc-line,.tc-native .tc-advice{padding:6px 7px}.tc-native .tc-advice{gap:4px}}
`;
