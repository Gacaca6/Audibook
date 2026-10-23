import { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";

/** Full-screen page opened from Journey or Discover (promise, routines…). */
export function SubScreen({ back, onBack, children, aside }: { back: string; onBack: () => void; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-[var(--ground)] text-[var(--ink)]">
      <div className="max-w-[412px] mx-auto px-4 pt-safe-header pb-32">
        <div className="flex items-center justify-between">
          <button onClick={onBack} className="flex items-center gap-1 h-11 pr-3 font-bold text-[15px]">
            <ChevronLeft className="w-5 h-5" /> {back}
          </button>
          {aside}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="px-1 pt-2">
      <h1 className="serif text-[32px] font-bold leading-tight tracking-tight">{children}</h1>
      {sub && <p className="muted text-sm leading-relaxed mt-1.5">{sub}</p>}
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" onClick={() => onChange(!on)} />;
}

export function SwitchRow({ title, desc, on, onChange }: { title: string; desc: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-3.5 py-3.5">
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-extrabold">{title}</span>
        <span className="block text-xs muted mt-0.5 leading-snug">{desc}</span>
      </span>
      <Switch on={on} onChange={onChange} label={title} />
    </div>
  );
}

export function Flame({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3c1 3.2 5 5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.7 2.2-4.6.2 1.6 1 2.6 1.8 2.6 0-3.2.2-5.6 1-8z" />
    </svg>
  );
}

/** Typeset cover for books we have no artwork for (the design's foil cover). */
export function TypesetCover({ title, author, className = "w-16 h-24", bg = "#6E2433" }: { title: string; author?: string; className?: string; bg?: string }) {
  return (
    <div className={`relative shrink-0 overflow-hidden rounded-[3px_8px_8px_3px] ${className}`} style={{ background: bg, boxShadow: "0 10px 24px var(--shadow)" }} aria-hidden="true">
      <div className="absolute inset-y-0 left-0 w-[8%] bg-black/25" />
      <div className="absolute inset-[7%] left-[14%] border border-[#E7C48A] rounded-[2px] flex flex-col items-center justify-center text-center p-1 text-[#F6EAD3]">
        {author && <span className="text-[7px] font-extrabold tracking-widest uppercase opacity-80 line-clamp-1">{author}</span>}
        <span className="serif italic font-semibold text-[13px] leading-tight line-clamp-3">{title}</span>
      </div>
    </div>
  );
}
