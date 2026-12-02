"use client";
import { ButtonHTMLAttributes, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes, forwardRef } from "react";

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`bg-white border border-slate-200 rounded-lg shadow-sm ${className}`}>{children}</div>;
}

export function CardBody({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`p-4 sm:p-6 ${className}`}>{children}</div>;
}

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary"|"secondary"|"success"|"danger"|"ghost" }>(
  ({ className = "", variant = "primary", ...props }, ref) => {
    const styles = {
      primary: "bg-slate-800 text-white hover:bg-slate-700 disabled:bg-slate-400",
      secondary: "bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 disabled:opacity-50",
      success: "bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-emerald-300",
      danger: "bg-red-700 text-white hover:bg-red-600 disabled:bg-red-300",
      ghost: "text-slate-700 hover:bg-slate-100 disabled:opacity-50",
    }[variant];
    return <button ref={ref} className={`inline-flex items-center justify-center rounded px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed ${styles} ${className}`} {...props} />;
  }
);
Button.displayName = "Button";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }>(
  ({ className = "", label, error, id, ...props }, ref) => {
    const inputId = id || props.name;
    return (
      <label className="block">
        {label && <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>}
        <input ref={ref} id={inputId} className={`w-full rounded border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-slate-400 ${error ? "border-red-500" : "border-slate-300"} ${className}`} {...props} />
        {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
      </label>
    );
  }
);
Input.displayName = "Input";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { label?: string; error?: string }>(
  ({ className = "", label, error, id, children, ...props }, ref) => {
    const inputId = id || props.name;
    return (
      <label className="block">
        {label && <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>}
        <select ref={ref} id={inputId} className={`w-full rounded border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-slate-400 ${error ? "border-red-500" : "border-slate-300"} ${className}`} {...props}>{children}</select>
        {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
      </label>
    );
  }
);
Select.displayName = "Select";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; error?: string }>(
  ({ className = "", label, error, id, ...props }, ref) => {
    const inputId = id || props.name;
    return (
      <label className="block">
        {label && <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>}
        <textarea ref={ref} id={inputId} className={`w-full rounded border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-slate-400 ${error ? "border-red-500" : "border-slate-300"} ${className}`} {...props} />
        {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
      </label>
    );
  }
);
Textarea.displayName = "Textarea";

export function Alert({ type = "info", message }: { type?: "info"|"success"|"error"; message: string }) {
  const styles = {
    info: "bg-blue-50 text-blue-800 border-blue-200",
    success: "bg-green-50 text-green-800 border-green-200",
    error: "bg-red-50 text-red-800 border-red-200",
  }[type];
  return <div className={`rounded border px-4 py-3 text-sm ${styles}`}>{message}</div>;
}

export function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "ok" | "warn" | "danger" }) {
  const styles = {
    neutral: "bg-slate-100 text-slate-700 border-slate-200",
    ok: "bg-green-50 text-green-700 border-green-200",
    warn: "bg-amber-50 text-amber-800 border-amber-200",
    danger: "bg-red-50 text-red-700 border-red-200",
  }[tone];
  return <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${styles}`}>{children}</span>;
}