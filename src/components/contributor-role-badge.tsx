import {
  BookOpen,
  Bug,
  Code2,
  Crown,
  FlaskConical,
  HeartHandshake,
  Landmark,
  Languages,
  LifeBuoy,
  Palette,
  Paintbrush,
  Rocket,
  ShieldAlert,
  Sparkles,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type RoleStyle = {
  icon: LucideIcon;
  className: string;
};

const ROLE_STYLES: Record<string, RoleStyle> = {
  "Founder & Lead Developer": {
    icon: Crown,
    className: "contributor-owner-badge",
  },
  Tester: {
    icon: FlaskConical,
    className: "border-cyan-400/35 bg-cyan-400/10 text-cyan-300 shadow-[0_0_16px_-7px_rgba(34,211,238,0.9)]",
  },
  "Beta Tester": {
    icon: Rocket,
    className: "border-violet-400/35 bg-violet-400/10 text-violet-300 shadow-[0_0_16px_-7px_rgba(167,139,250,0.9)]",
  },
  Developer: {
    icon: Code2,
    className: "border-blue-400/35 bg-blue-400/10 text-blue-300 shadow-[0_0_16px_-7px_rgba(96,165,250,0.9)]",
  },
  "Bug Hunter": {
    icon: Bug,
    className: "border-amber-400/35 bg-amber-400/10 text-amber-300 shadow-[0_0_16px_-7px_rgba(251,191,36,0.9)]",
  },
  "Security Researcher": {
    icon: ShieldAlert,
    className: "border-rose-400/35 bg-rose-400/10 text-rose-300 shadow-[0_0_16px_-7px_rgba(251,113,133,0.9)]",
  },
  "UI/UX Designer": {
    icon: Palette,
    className: "border-pink-400/35 bg-pink-400/10 text-pink-300 shadow-[0_0_16px_-7px_rgba(244,114,182,0.9)]",
  },
  "Graphic Designer": {
    icon: Paintbrush,
    className: "border-fuchsia-400/35 bg-fuchsia-400/10 text-fuchsia-300 shadow-[0_0_16px_-7px_rgba(232,121,249,0.9)]",
  },
  "Community Manager": {
    icon: Users,
    className: "border-teal-400/35 bg-teal-400/10 text-teal-300 shadow-[0_0_16px_-7px_rgba(45,212,191,0.9)]",
  },
  Support: {
    icon: LifeBuoy,
    className: "border-sky-400/35 bg-sky-400/10 text-sky-300 shadow-[0_0_16px_-7px_rgba(56,189,248,0.9)]",
  },
  Documentation: {
    icon: BookOpen,
    className: "border-slate-400/35 bg-slate-400/10 text-slate-300 shadow-[0_0_16px_-7px_rgba(148,163,184,0.8)]",
  },
  Finance: {
    icon: Landmark,
    className: "border-emerald-400/35 bg-emerald-400/10 text-emerald-300 shadow-[0_0_16px_-7px_rgba(52,211,153,0.9)]",
  },
  Translator: {
    icon: Languages,
    className: "border-indigo-400/35 bg-indigo-400/10 text-indigo-300 shadow-[0_0_16px_-7px_rgba(129,140,248,0.9)]",
  },
  Contributor: {
    icon: HeartHandshake,
    className: "border-white/15 bg-white/[0.06] text-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]",
  },
};

const FALLBACK_STYLE: RoleStyle = {
  icon: Sparkles,
  className: "border-white/15 bg-white/[0.06] text-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]",
};

export function contributorRoleStyle(role: string): RoleStyle {
  return ROLE_STYLES[role] ?? FALLBACK_STYLE;
}

export function ContributorRoleBadge({ role, className }: { role: string; className?: string }) {
  const style = contributorRoleStyle(role);
  const Icon = style.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase leading-5 tracking-[0.12em]",
        style.className,
        className,
      )}
    >
      <Icon className="size-3 shrink-0" />
      {role}
    </span>
  );
}
