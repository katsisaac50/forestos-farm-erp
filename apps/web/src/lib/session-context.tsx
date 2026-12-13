'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiError, getData, getDataForOrganization } from '@/lib/api';

export type SessionStatus =
  | 'checking'
  | 'authenticated'
  | 'unauthenticated'
  | 'unavailable';

export type SessionUser = {
  id: string;
  email: string;
  role: string;
};

export type SessionOrganization = {
  organizationId: string;
  slug: string;
  name: string;
  roles: string[];
};

export type OrganizationStatus = 'loading' | 'ready' | 'unavailable';

type LoginCredentials = {
  email: string;
  password: string;
};

type SessionContextValue = {
  status: SessionStatus;
  user: SessionUser | null;
  organizations: SessionOrganization[];
  activeOrganizationId: string | null;
  organizationStatus: OrganizationStatus;
  refreshOrganizations: () => Promise<void>;
  switchOrganization: (organizationId: string) => Promise<void>;
  refreshSession: () => Promise<SessionStatus>;
  login: (credentials: LoginCredentials) => Promise<SessionStatus>;
  logout: () => void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

const API =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';

function clearAuthentication() {
  localStorage.removeItem('forestos_token');
  localStorage.removeItem('forestos_user');
  localStorage.removeItem('forestos_organization_id');
  localStorage.removeItem('forestos_active_organization');
}

function readCachedUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem('forestos_user');
    if (!raw) return null;

    const value: unknown = JSON.parse(raw);

    if (
      typeof value === 'object' &&
      value !== null &&
      'id' in value &&
      'email' in value &&
      'role' in value &&
      typeof value.id === 'string' &&
      typeof value.email === 'string' &&
      typeof value.role === 'string'
    ) {
      return value as SessionUser;
    }
  } catch {
    // Cached display data is optional and never authenticates a user.
  }

  return null;
}

export function SessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<SessionStatus>('checking');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [organizations, setOrganizations] = useState<SessionOrganization[]>([]);
  const [activeOrganizationId, setActiveOrganizationId] = useState<string | null>(null);
  const [organizationStatus, setOrganizationStatus] = useState<OrganizationStatus>('loading');
  const requestVersion = useRef(0);
  const organizationRequestVersion = useRef(0);


  const refreshOrganizations = useCallback(async (): Promise<void> => {
    const sessionVersion = requestVersion.current;
    const organizationVersion = ++organizationRequestVersion.current;
    const isCurrent = () =>
      sessionVersion === requestVersion.current &&
      organizationVersion === organizationRequestVersion.current;

    setOrganizationStatus('loading');

    try {
      const response = await getData<{ organizations?: SessionOrganization[] }>(
        '/organization-access/mine',
      );
      if (!isCurrent()) return;

      const list = Array.isArray(response?.organizations)
        ? response.organizations
            .filter(
              (item): item is SessionOrganization =>
                !!item &&
                typeof item.organizationId === 'string' &&
                typeof item.slug === 'string' &&
                typeof item.name === 'string' &&
                Array.isArray(item.roles),
            )
            .map(item => ({
              ...item,
              roles: item.roles.filter(
                (role): role is string => typeof role === 'string',
              ),
            }))
        : [];

      if (!isCurrent()) return;
      setOrganizations(list);

      let savedId: string | null = null;
      try {
        savedId =
          localStorage.getItem('forestos_organization_id') ||
          localStorage.getItem('forestos_active_organization');
      } catch {
        savedId = null;
      }

      let candidate = savedId && list.some(
        organization => organization.organizationId === savedId,
      )
        ? savedId
        : null;

      // Default to the first active membership when there is no valid
      // previously selected organization. The server context is verified below.
      if (!candidate && list.length > 0) {
        candidate = list[0].organizationId;
      }

      if (!candidate) {
        localStorage.removeItem('forestos_organization_id');
        localStorage.removeItem('forestos_active_organization');
        setActiveOrganizationId(null);
        setOrganizationStatus('ready');
        return;
      }

      try {
        const verified = await getDataForOrganization<{
          context?: { organizationId?: string };
        }>('/organization-access/context', candidate);
        if (!isCurrent()) return;

        if (verified?.context?.organizationId !== candidate) {
          throw new Error('The server did not confirm the requested organization.');
        }

        localStorage.setItem('forestos_organization_id', candidate);
        localStorage.setItem('forestos_active_organization', candidate);
        setActiveOrganizationId(candidate);
      } catch (error) {
        if (error instanceof ApiError && [400, 403, 404].includes(error.status)) {
          localStorage.removeItem('forestos_organization_id');
          localStorage.removeItem('forestos_active_organization');
          setActiveOrganizationId(null);
        } else {
          throw error;
        }
      }

      if (!isCurrent()) return;
      setOrganizationStatus('ready');
    } catch {
      // Ignore responses belonging to a session that has since changed.
      if (!isCurrent()) return;
      // Keep the authenticated session; organization availability is reported separately.
      setOrganizationStatus('unavailable');
    }
  }, []);

  const switchOrganization = useCallback(async (
    organizationId: string,
  ): Promise<void> => {
    const target = organizations.find(
      organization => organization.organizationId === organizationId,
    );

    if (!target) {
      throw new Error('You do not have an active membership in that organization.');
    }

    const verified = await getDataForOrganization<{
      context?: { organizationId?: string };
    }>('/organization-access/context', organizationId);

    if (verified?.context?.organizationId !== organizationId) {
      throw new Error('The server could not verify the selected organization.');
    }

    localStorage.setItem('forestos_organization_id', organizationId);
    localStorage.setItem('forestos_active_organization', organizationId);
    setActiveOrganizationId(organizationId);
  }, [organizations]);

  const refreshSession = useCallback(async (): Promise<SessionStatus> => {
    const version = ++requestVersion.current;

    let token: string | null;

    try {
      token = localStorage.getItem('forestos_token');
    } catch {
      if (version === requestVersion.current) {
        setUser(null);
        setStatus('unavailable');
      }
      return 'unavailable';
    }

    if (!token) {
      if (version === requestVersion.current) {
        organizationRequestVersion.current += 1;
        clearAuthentication();
        setUser(null);
        setOrganizations([]);
        setActiveOrganizationId(null);
        setOrganizationStatus('ready');
        setStatus('unauthenticated');
      }
      return 'unauthenticated';
    }

    if (version === requestVersion.current) {
      setStatus('checking');
      setUser(null);
    }

    try {
      const authenticatedUser = await getData<SessionUser>('/auth/me');

      if (version !== requestVersion.current) return 'checking';

      if (
        !authenticatedUser ||
        typeof authenticatedUser.id !== 'string' ||
        typeof authenticatedUser.email !== 'string' ||
        typeof authenticatedUser.role !== 'string'
      ) {
        setUser(null);
        setStatus('unavailable');
        return 'unavailable';
      }

      setUser(authenticatedUser);

      try {
        localStorage.setItem(
          'forestos_user',
          JSON.stringify(authenticatedUser),
        );
      } catch {
        // Session validation must not depend on cached user storage.
      }

      await refreshOrganizations();
      if (version !== requestVersion.current) return 'checking';

      setStatus('authenticated');
      return 'authenticated';
    } catch (error) {
      if (version !== requestVersion.current) return 'checking';

      if (error instanceof ApiError && error.status === 401) {
        organizationRequestVersion.current += 1;
        clearAuthentication();
        setUser(null);
        setOrganizations([]);
        setActiveOrganizationId(null);
        setOrganizationStatus('ready');
        setStatus('unauthenticated');
        return 'unauthenticated';
      }

      // Preserve potentially valid credentials during network/server failure.
      setUser(null);
      setStatus('unavailable');
      return 'unavailable';
    }
  }, [refreshOrganizations]);

  const login = useCallback(
    async ({
      email,
      password,
    }: LoginCredentials): Promise<SessionStatus> => {
      let response: Response;

      try {
        response = await fetch(`${API}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
      } catch {
        throw new ApiError(
          0,
          'Unable to reach ForestOS. Check your connection and try again.',
          'network',
        );
      }

      const responseData: unknown = await response.json().catch(() => null);

      const payload =
        typeof responseData === 'object' && responseData !== null
          ? (responseData as Record<string, unknown>)
          : {};

      if (!response.ok) {
        if (response.status === 401) {
          throw new ApiError(401, 'Email or password is incorrect.');
        }

        if (response.status >= 500) {
          throw new ApiError(
            response.status,
            'ForestOS is temporarily unavailable. Please try again.',
          );
        }

        const message =
          typeof payload.message === 'string'
            ? payload.message
            : 'Sign in failed. Check your details and try again.';

        throw new ApiError(response.status, message);
      }

      const accessToken = payload.accessToken;

      const responseUser =
        typeof payload.user === 'object' && payload.user !== null
          ? (payload.user as Record<string, unknown>)
          : null;

      if (
        typeof accessToken !== 'string' ||
        !accessToken ||
        !responseUser ||
        typeof responseUser.id !== 'string' ||
        typeof responseUser.email !== 'string' ||
        typeof responseUser.role !== 'string'
      ) {
        throw new Error('The server returned an invalid login response.');
      }

      // Preserve the previous workspace preference across login.
      // This ID is only a preference and is revalidated against active
      // memberships and server context before it becomes active.
      let preferredOrganizationId: string | null = null;

      try {
        preferredOrganizationId =
          localStorage.getItem('forestos_organization_id') ||
          localStorage.getItem('forestos_active_organization');
      } catch {
        preferredOrganizationId = null;
      }

      // Start a fresh authentication context.
      clearAuthentication();

      // Restore only the preferred ID, not the previous authentication data.
      if (preferredOrganizationId) {
        localStorage.setItem('forestos_organization_id', preferredOrganizationId);
        localStorage.setItem('forestos_active_organization', preferredOrganizationId);
      }

      localStorage.setItem('forestos_token', accessToken);
      localStorage.setItem('forestos_user', JSON.stringify(responseUser));

      const result = await refreshSession();

      return result;
    },
    [refreshSession],
  );

  const logout = useCallback(() => {
    // Invalidate any pending validation request.
    requestVersion.current += 1;
    organizationRequestVersion.current += 1;

    clearAuthentication();
    setUser(null);
    setOrganizations([]);
    setActiveOrganizationId(null);
    setOrganizationStatus('ready');
    setStatus('unauthenticated');
  }, []);

  useEffect(() => {
    void refreshSession();

    return () => {
      requestVersion.current += 1;
      organizationRequestVersion.current += 1;
    };
  }, [refreshSession]);

  const value = useMemo(
    () => ({
      status,
      user,
      organizations,
      activeOrganizationId,
      organizationStatus,
      refreshOrganizations,
      switchOrganization,
      refreshSession,
      login,
      logout,
    }),
    [
      status,
      user,
      organizations,
      activeOrganizationId,
      organizationStatus,
      refreshOrganizations,
      switchOrganization,
      refreshSession,
      login,
      logout,
    ],
  );

  return (
    <SessionContext.Provider value={value}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);

  if (!context) {
    throw new Error('useSession must be used inside SessionProvider.');
  }

  return context;
}