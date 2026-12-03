/**
 * Server-side Supabase Auth integration.
 * Communicates directly with Supabase Auth REST endpoints using anonymous key.
 * Never logs credentials or returned tokens.
 */

export interface SanitizedUser {
  id: string;
  email: string;
}

export interface SupabaseTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: {
    id: string;
    email?: string;
  };
}

export interface AuthSuccessResult {
  user: SanitizedUser;
  tokens: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  };
}

export interface AuthErrorResult {
  error: string;
  status: number;
}

export type AuthResult = AuthSuccessResult | AuthErrorResult;

async function confirmUserByEmail(
  supabaseUrl: string,
  serviceRoleKey: string,
  email: string
): Promise<boolean> {
  try {
    const listUrl = new URL('/auth/v1/admin/users?page=1&per_page=1000', supabaseUrl).toString();
    const listRes = await fetch(listUrl, {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
    });
    if (!listRes.ok) return false;

    const listData = (await listRes.json()) as {
      users?: Array<{ id: string; email?: string; email_confirmed_at?: string | null }>;
    };
    const target = (listData.users || []).find(
      (u) => (u.email || '').toLowerCase() === email.toLowerCase()
    );
    if (!target?.id) return false;

    if (target.email_confirmed_at) return true;

    const updateUrl = new URL(`/auth/v1/admin/users/${target.id}`, supabaseUrl).toString();
    const updateRes = await fetch(updateUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({ email_confirm: true }),
    });
    return updateRes.ok;
  } catch {
    return false;
  }
}

async function ensureAdminConfirmedUser(
  supabaseUrl: string,
  serviceRoleKey: string,
  email: string,
  password: string
): Promise<'created' | 'exists' | 'failed'> {
  try {
    const createUrl = new URL('/auth/v1/admin/users', supabaseUrl).toString();
    const createRes = await fetch(createUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
      }),
    });

    if (createRes.ok) {
      return 'created';
    }

    const confirmed = await confirmUserByEmail(supabaseUrl, serviceRoleKey, email);
    return confirmed ? 'exists' : 'failed';
  } catch {
    return 'failed';
  }
}

export async function supabaseSignIn(
  supabaseUrl: string,
  anonKey: string,
  email: string,
  password: string,
  serviceRoleKey?: string
): Promise<AuthResult> {
  try {
    const endpoint = new URL('/auth/v1/token?grant_type=password', supabaseUrl).toString();
    const attemptSignIn = async () =>
      fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
        },
        body: JSON.stringify({ email, password }),
      });

    let res = await attemptSignIn();
    let data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

    if (!res.ok) {
      const msg =
        typeof data.error_description === 'string'
          ? data.error_description
          : typeof data.msg === 'string'
            ? data.msg
            : typeof data.message === 'string'
              ? data.message
              : 'Authentication failed';

      // Auto-confirm unconfirmed accounts when serviceRoleKey is available
      if (serviceRoleKey && /email not confirmed/i.test(msg)) {
        const confirmed = await confirmUserByEmail(supabaseUrl, serviceRoleKey, email);
        if (confirmed) {
          res = await attemptSignIn();
          data = (await res.json()) as Record<string, unknown>;
        }
      }

      if (!res.ok) {
        const retryMsg =
          typeof data.error_description === 'string'
            ? data.error_description
            : typeof data.msg === 'string'
              ? data.msg
              : typeof data.message === 'string'
                ? data.message
                : 'Authentication failed';
        return { error: retryMsg, status: res.status };
      }
    }

    const payload = data as unknown as SupabaseTokenResponse;
    if (!payload.access_token || !payload.refresh_token || !payload.user?.id) {
      return { error: 'Invalid response from auth provider', status: 502 };
    }

    return {
      user: {
        id: payload.user.id,
        email: payload.user.email ?? '',
      },
      tokens: {
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token,
        expiresIn: payload.expires_in || 3600,
      },
    };
  } catch {
    return { error: 'Failed to communicate with authentication service', status: 503 };
  }
}

export async function supabaseSignUp(
  supabaseUrl: string,
  anonKey: string,
  email: string,
  password: string,
  serviceRoleKey?: string
): Promise<AuthResult> {
  try {
    const endpoint = new URL('/auth/v1/signup', supabaseUrl).toString();
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
      },
      body: JSON.stringify({ email, password }),
    });

    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        typeof data.error_description === 'string'
          ? data.error_description
          : typeof data.msg === 'string'
            ? data.msg
            : typeof data.message === 'string'
              ? data.message
              : 'Registration failed';

      const isAlreadyRegistered = /already registered|already exists/i.test(msg);
      const isRateLimited = res.status === 429 || /security purposes|rate limit/i.test(msg);

      if (serviceRoleKey && (isAlreadyRegistered || isRateLimited)) {
        await ensureAdminConfirmedUser(supabaseUrl, serviceRoleKey, email, password);
        const signInResult = await supabaseSignIn(supabaseUrl, anonKey, email, password, serviceRoleKey);
        if (!('error' in signInResult)) {
          return signInResult;
        }
        if (isAlreadyRegistered) {
          return { error: 'An account with this email already exists. Please sign in.', status: 409 };
        }
      } else if (isAlreadyRegistered) {
        const signInResult = await supabaseSignIn(supabaseUrl, anonKey, email, password, serviceRoleKey);
        if (!('error' in signInResult)) {
          return signInResult;
        }
        return { error: 'An account with this email already exists. Please sign in.', status: 409 };
      }

      return { error: msg, status: res.status };
    }

    const payload = data as unknown as SupabaseTokenResponse;
    if (payload.access_token && payload.refresh_token && payload.user?.id) {
      return {
        user: {
          id: payload.user.id,
          email: payload.user.email ?? '',
        },
        tokens: {
          accessToken: payload.access_token,
          refreshToken: payload.refresh_token,
          expiresIn: payload.expires_in || 3600,
        },
      };
    }

    // No tokens returned (e.g. email confirmation was required or user already existed unconfirmed):
    // Auto-confirm if possible and sign the user right in.
    if (serviceRoleKey) {
      await ensureAdminConfirmedUser(supabaseUrl, serviceRoleKey, email, password);
    }
    const immediateSignIn = await supabaseSignIn(supabaseUrl, anonKey, email, password, serviceRoleKey);
    if (!('error' in immediateSignIn)) {
      return immediateSignIn;
    }

    if (payload.user?.id) {
      return {
        user: {
          id: payload.user.id,
          email: payload.user.email ?? '',
        },
        tokens: {
          accessToken: '',
          refreshToken: '',
          expiresIn: 0,
        },
      };
    }

    return { error: 'An account with this email already exists. Please sign in.', status: 409 };
  } catch {
    return { error: 'Failed to communicate with authentication service', status: 503 };
  }
}

export async function supabaseRefreshToken(
  supabaseUrl: string,
  anonKey: string,
  refreshToken: string
): Promise<AuthResult> {
  try {
    const endpoint = new URL('/auth/v1/token?grant_type=refresh_token', supabaseUrl).toString();
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    const data = await res.json() as Record<string, unknown>;
    if (!res.ok) {
      return { error: 'Token refresh failed', status: res.status };
    }

    const payload = data as unknown as SupabaseTokenResponse;
    if (!payload.access_token || !payload.refresh_token || !payload.user?.id) {
      return { error: 'Invalid refresh response', status: 502 };
    }

    return {
      user: {
        id: payload.user.id,
        email: payload.user.email ?? '',
      },
      tokens: {
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token,
        expiresIn: payload.expires_in || 3600,
      },
    };
  } catch {
    return { error: 'Network failure during refresh', status: 503 };
  }
}

export async function supabaseGetUser(
  supabaseUrl: string,
  anonKey: string,
  accessToken: string
): Promise<{ user: SanitizedUser | null; error?: string }> {
  try {
    const endpoint = new URL('/auth/v1/user', supabaseUrl).toString();
    const res = await fetch(endpoint, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!res.ok) {
      return { user: null, error: 'Unauthorized' };
    }

    const data = await res.json() as { id: string; email?: string };
    if (!data.id) return { user: null, error: 'User not found' };

    return {
      user: {
        id: data.id,
        email: data.email ?? '',
      },
    };
  } catch {
    return { user: null, error: 'Failed to retrieve user' };
  }
}

export async function supabaseRevokeToken(
  supabaseUrl: string,
  anonKey: string,
  accessToken: string
): Promise<void> {
  try {
    const endpoint = new URL('/auth/v1/logout', supabaseUrl).toString();
    await fetch(endpoint, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });
  } catch {
    // Best-effort logout revocation
  }
}

export async function fetchUserTier(
  supabaseUrl: string,
  anonKey: string,
  accessToken: string,
  userId: string
): Promise<'pro' | 'free'> {
  try {
    const endpoint = new URL('/rest/v1/subscriptions', supabaseUrl);
    endpoint.searchParams.set('user_id', `eq.${userId}`);
    endpoint.searchParams.set('status', 'eq.active');
    endpoint.searchParams.set('select', 'status,expires_at');
    endpoint.searchParams.set('order', 'expires_at.desc');
    endpoint.searchParams.set('limit', '1');

    const res = await fetch(endpoint.toString(), {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!res.ok) return 'free';

    const subs = await res.json() as Array<{ status: string; expires_at: string | null }>;
    const sub = subs?.[0];
    if (sub) {
      if (sub.expires_at) {
        const expires = new Date(sub.expires_at).getTime();
        if (expires > Date.now()) return 'pro';
      } else {
        return 'pro';
      }
    }
    return 'free';
  } catch {
    return 'free';
  }
}
