import { useEffect, useRef, useState, type ReactNode } from 'react';

/** A button with a small menu. Closes on a click elsewhere, Escape or a choice. */
export function Menu({ button, label, className = 'icon', align = 'left', menuClass = '', children }: {
  button: ReactNode; label: string; className?: string; align?: 'left' | 'right'; menuClass?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    root.current?.querySelector<HTMLElement>('[aria-checked=true], [role=menuitem], [role=menuitemcheckbox]')?.focus();
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <span className="menu-anchor" ref={root}>
      <button className={className} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{button}</button>
      {open && (
        <span className={`menu menu-${align} ${menuClass}`} role="menu" onClick={(e) => { e.stopPropagation(); if ((e.target as Element).closest('[role=menuitem]')) setOpen(false); }}>
          {children}
        </span>
      )}
    </span>
  );
}
