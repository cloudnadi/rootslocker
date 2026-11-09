'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '@/components/ui';

export interface NavItem {
  href: string;
  label: string;
}

/**
 * A header dropdown that works from the keyboard. The button is a disclosure (aria-expanded, aria-controls):
 * Enter/Space toggle it, ArrowDown opens it and moves to the first link, ArrowUp/ArrowDown/Home/End move between
 * links, Escape closes it and returns to the button, and Tab or a click elsewhere closes it.
 */
export function NavDropdown({ label, items, active, onNavigate }: { label: string; items: NavItem[]; active?: boolean; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const focusFirst = useRef(false);
  const menuId = useId();

  const links = () => Array.from(root.current?.querySelectorAll<HTMLAnchorElement>('[data-menu-item]') ?? []);
  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    if (focusFirst.current) {
      focusFirst.current = false;
      links()[0]?.focus();
    }
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.target === button.current) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (open) links()[0]?.focus();
        else {
          focusFirst.current = true;
          setOpen(true);
        }
      }
      return;
    }
    const all = links();
    const i = all.indexOf(e.target as HTMLAnchorElement);
    if (i < 0) return;
    const move = (to: number) => {
      e.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    };
    if (e.key === 'ArrowDown') move(i + 1);
    else if (e.key === 'ArrowUp') move(i - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(all.length - 1);
  };

  return (
    <li ref={root} className="relative" onKeyDown={onKeyDown} onBlur={(e) => { if (open && !root.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-2 xl:px-2.5 text-sm font-medium hover:bg-navy-800/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800',
          active ? 'text-navy-800 underline decoration-accent-500 decoration-2 underline-offset-8' : 'text-charcoal-800',
        )}
      >
        {label}
        <svg viewBox="0 0 12 12" className={cx('h-3 w-3 transition-transform', open && 'rotate-180')} aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul id={menuId} className="absolute left-0 top-full z-50 mt-2 min-w-[15rem] rounded-2xl border border-line bg-white p-2 shadow-card">
          {items.map((item) => (
            <li key={item.href}>
              <Link
                data-menu-item
                href={item.href}
                onClick={() => {
                  setOpen(false);
                  onNavigate?.();
                }}
                className="block rounded-xl px-3 py-2.5 text-sm font-medium text-charcoal-900 hover:bg-navy-800/5 focus-visible:bg-navy-800/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy-800"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
