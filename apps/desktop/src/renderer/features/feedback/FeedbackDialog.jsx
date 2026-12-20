import { createPortal } from 'react-dom';
import { useLayoutEffect,useRef } from 'react';
export default function FeedbackDialog({title,onClose,children,headerContent}){
  const ref=useRef(null),close=useRef(onClose);close.current=onClose;
  useLayoutEffect(()=>{const previous=document.activeElement;const shell=ref.current;
    const handler=event=>{if(event.key==='?'||((event.ctrlKey||event.metaKey)&&['f','k','z'].includes(event.key.toLowerCase()))){event.preventDefault();event.stopPropagation();}
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close.current();}
      if(event.key==='Tab'){const items=[...shell.querySelectorAll('button,a,input,select,textarea,[tabindex="0"]')].filter(el=>!el.disabled);
        if(!items.length){event.preventDefault();return;}const first=items[0],last=items.at(-1);
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}};
    document.addEventListener('keydown',handler,true);shell.querySelector('button')?.focus();
    return()=>{document.removeEventListener('keydown',handler,true);if(previous?.isConnected)previous.focus();};},[]);
  return createPortal(<div className="feedback-dialog-backdrop"><section ref={ref} className="feedback-dialog" role="dialog" aria-modal="true" aria-labelledby="feedback-dialog-heading">
    <header><h2 id="feedback-dialog-heading">{title}</h2><button className="btn btn-ghost" aria-label="Close dialog" onClick={onClose}>×</button></header>
    {headerContent&&<div className="feedback-dialog-subhead">{headerContent}</div>}
    <div className="feedback-dialog-content">{children}</div><footer><button className="btn btn-secondary" onClick={onClose}>Close</button></footer>
  </section></div>,document.body);
}
