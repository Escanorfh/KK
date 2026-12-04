"use client";

import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { apiFetch, ApiError } from "@/lib/api";
import { clearCachedTextValues } from "@/lib/text-cache";
import type { AuthResponse, User } from "@/lib/types";
import { useRouter, usePathname } from "next/navigation";

interface AuthCtx {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  const refresh = useCallback(async () => {
    try {
      const res = await apiFetch<AuthResponse>("/api/auth/me");
      setUser(res.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // Route only after the initial /api/auth/me resolves. Redirecting while
  // `loading` is true (user === null on first render) bounces protected pages
  // to /login before the session is known, which loses the page on refresh.
  useEffect(() => {
    if (loading) return;

    if (user) {
      if (pathname === "/login") {
        router.replace(user.password_change_required ? "/change-password" : "/dashboard");
        return;
      }
      if (user.password_change_required && pathname !== "/change-password") {
        router.replace("/change-password");
      }
      return;
    }

    if (pathname !== "/login" && pathname !== "/change-password") {
      router.replace("/login");
    }
  }, [loading, user, pathname, router]);

  const login = async (username: string, password: string) => {
    const res = await apiFetch<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    clearCachedTextValues();
    setUser(res.user);
    router.push(res.user.password_change_required ? "/change-password" : "/dashboard");
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    const res = await apiFetch<{ ok: boolean; user: User }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword, confirmPassword: newPassword }),
    });
    setUser(res.user);
    router.push("/dashboard");
  };

  const logout = async () => {
    try { await apiFetch("/api/auth/logout", { method: "POST" }); } catch {}
    clearCachedTextValues();
    setUser(null);
    router.push("/login");
  };

  return <Ctx.Provider value={{ user, loading, login, changePassword, logout, refresh }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}