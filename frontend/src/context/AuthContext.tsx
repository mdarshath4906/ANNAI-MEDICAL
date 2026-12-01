import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { apiFetch, getStoredToken, setStoredToken } from "../api/client";
import type { BootstrapStatus, TokenResponse, User } from "../types";

interface AuthContextValue {
  user: User | null;
  shopName: string;
  needsSetup: boolean;
  loading: boolean;
  login: (usernameOrEmail: string, password: string) => Promise<void>;
  bootstrapAdmin: (payload: {
    shop_name: string;
    full_name: string;
    username: string;
    email: string;
    phone?: string;
    password: string;
  }) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  setShopName: (name: string) => void;
  hasPermission: (code: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [shopName, setShopName] = useState<string>("ANNAI MEDICAL");
  const [needsSetup, setNeedsSetup] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  const initialize = useCallback(async () => {
    setLoading(true);
    try {
      const status = await apiFetch<BootstrapStatus>("/auth/bootstrap-status");
      setNeedsSetup(status.needs_setup);
      setShopName(status.shop_name || "ANNAI MEDICAL");

      const token = getStoredToken();
      if (token && !status.needs_setup) {
        try {
          const me = await apiFetch<User>("/auth/me");
          setUser(me);
        } catch {
          setStoredToken(null);
          setUser(null);
        }
      } else {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  const login = useCallback(async (usernameOrEmail: string, password: string) => {
    const res = await apiFetch<TokenResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username_or_email: usernameOrEmail,
        password,
      }),
    });
    setStoredToken(res.access_token);
    setUser(res.user);
    setNeedsSetup(false);
  }, []);

  const bootstrapAdmin = useCallback(
    async (payload: {
      shop_name: string;
      full_name: string;
      username: string;
      email: string;
      phone?: string;
      password: string;
    }) => {
      const res = await apiFetch<TokenResponse>("/auth/bootstrap", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setStoredToken(res.access_token);
      setUser(res.user);
      setShopName(payload.shop_name);
      setNeedsSetup(false);
    },
    []
  );

  const logout = useCallback(() => {
    setStoredToken(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const me = await apiFetch<User>("/auth/me");
    setUser(me);
  }, []);

  const hasPermission = useCallback(
    (code: string) => {
      if (!user) return false;
      if (user.role_name === "admin") return true;
      return user.permissions.includes(code);
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        shopName,
        needsSetup,
        loading,
        login,
        bootstrapAdmin,
        logout,
        refreshUser,
        setShopName,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
