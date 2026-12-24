// Full-screen messages (no WebGL, lost graphics card) in the look of the game. No imports: it must work when nothing else does. Owner: ui.
let box: HTMLDivElement | null = null;
const CSS = `#notice{position:fixed;inset:0;z-index:1000;background:#0b121a;color:#f5eedf;font:600 clamp(15px,min(1.95vh,1.55vw),46px)/1.45 'Glim Sign','Segoe UI',system-ui,sans-serif;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-end;padding:4em max(4em,calc((100vw - 200vh)/2 + 4em))}
#notice h1{font-size:3.4em;line-height:1.05;font-weight:640;letter-spacing:-.012em;margin:0 0 .42em -.03em}
#notice p{margin:0 0 1.7em;max-width:32em;color:rgba(245,238,223,.84)}
#notice div{display:flex;gap:2.1em}
#notice button{font:inherit;color:inherit;background:none;border:0;padding:.3em 0;cursor:pointer;outline:none;position:relative}
#notice button::after{content:'';position:absolute;left:0;right:0;bottom:0;height:.15em;border-radius:.1em;background:#ffb454;transform:scaleX(0);transform-origin:0 50%;transition:transform .22s cubic-bezier(.2,.8,.2,1)}
#notice button:focus::after,#notice button:hover::after{transform:none}`;

/** Returns a function that takes the message away again. The first button has the focus: Enter or Space presses it. */
export function notice(title: string, text: string, buttons: { label: string; run: () => void }[] = []): () => void {
  box?.remove(); const make = <K extends keyof HTMLElementTagNameMap>(tag: K, t = '') => { const e = document.createElement(tag); e.textContent = t; return e; };
  const el = (box = make('div')); el.id = 'notice'; el.dataset.ui = '1'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-label', title);
  const row = make('div'), list = buttons.map((b) => { const e = make('button', b.label); e.type = 'button'; e.onclick = b.run; return e; }); row.append(...list);
  el.append(make('style', CSS), make('h1', title), make('p', text), row); document.body.append(el); document.exitPointerLock?.(); document.body.style.cursor = ''; list[0]?.focus();
  return () => { el.remove(); if (box === el) box = null; };
}
