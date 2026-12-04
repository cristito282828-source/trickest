'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import SkaterOrbitalCanvas from '@/components/SkaterOrbitalCanvas';

interface PendingGame {
  status: string;
  opponent: PublicUser;
  viewerRole: 'challenger' | 'opponent' | 'judge';
}

interface PublicUser {
  username: string | null;
  name: string | null;
  photo: string | null;
}

interface Candidate extends PublicUser {
  role: string;
  distanceMeters: number;
  availability: 'available' | 'pending' | 'occupied';
}

export default function SkateGamesPage() {
  const t = useTranslations('skateGamesPage');
  const [nearbyUsers, setNearbyUsers] = useState<Candidate[]>([]);
  const [loadingNearbyUsers, setLoadingNearbyUsers] = useState(true);
  const [nearbyUsersError, setNearbyUsersError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingChallengeUsernames, setPendingChallengeUsernames] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadGames = useCallback(async () => {
    try {
      const response = await fetch('/api/skate-games');
      const result: unknown = await response.json();
      if (!response.ok || !isResponse(result)) throw new Error(getError(result) || t('loadError'));
      const games = getData(result).games;
      if (!Array.isArray(games)) throw new Error(t('loadError'));
      const pendingChallenges = (games as PendingGame[])
        .filter((game) => game.status === 'PENDING_ACCEPTANCE' && game.viewerRole === 'challenger')
        .map((game) => game.opponent.username)
        .filter((username): username is string => Boolean(username));
      setPendingChallengeUsernames(new Set(pendingChallenges));
      setError('');
    } catch (loadError) {
      console.error('Error loading skate games:', loadError);
      setError(loadError instanceof Error ? loadError.message : t('loadError'));
    }
  }, [t]);

  useEffect(() => {
    void loadGames();
    const interval = window.setInterval(() => void loadGames(), 15_000);
    return () => window.clearInterval(interval);
  }, [loadGames]);

  const loadNearbyUsers = useCallback(async () => {
    setLoadingNearbyUsers(true);
    setNearbyUsersError('');
    try {
      const response = await fetch('/api/skate-games/users', { cache: 'no-store' });
      const result: unknown = await response.json();
      if (!response.ok || !isResponse(result)) {
        throw new Error(response.status === 400 ? t('locationRequired') : t('nearbyUsersError'));
      }
      const users = getData(result).users;
      if (!Array.isArray(users)) throw new Error(t('nearbyUsersError'));
      setNearbyUsers(users as Candidate[]);
    } catch (loadError) {
      console.error('Error loading nearby skaters:', loadError);
      setNearbyUsersError(loadError instanceof Error ? loadError.message : t('nearbyUsersError'));
      setNearbyUsers([]);
    } finally {
      setLoadingNearbyUsers(false);
    }
  }, [t]);

  useEffect(() => {
    void loadNearbyUsers();
  }, [loadNearbyUsers]);

  useEffect(() => {
    const refreshNearbyUsers = () => void loadNearbyUsers();
    window.addEventListener('skater-location-updated', refreshNearbyUsers);
    const interval = nearbyUsersError
      ? null
      : window.setInterval(refreshNearbyUsers, 30_000);
    return () => {
      window.removeEventListener('skater-location-updated', refreshNearbyUsers);
      if (interval !== null) window.clearInterval(interval);
    };
  }, [loadNearbyUsers, nearbyUsersError]);

  const createGame = async (opponent: Candidate) => {
    if (saving || !opponent.username) return;
    const opponentUsername = opponent.username;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const response = await fetch('/api/skate-games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opponentUsername }),
      });
      const result: unknown = await response.json();
      if (!response.ok || !isResponse(result)) throw new Error(getError(result) || t('createError'));
      setPendingChallengeUsernames((current) => new Set(current).add(opponentUsername));
      setSuccess(t('challengeSent', { name: userName(opponent) }));
      await loadGames();
      await loadNearbyUsers();
    } catch (createError) {
      console.error('Error creating skate game:', createError);
      setError(createError instanceof Error ? createError.message : t('createError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <main
      className="relative w-full overflow-hidden bg-neutral-950 text-white"
      style={{
        marginTop: 'var(--dashboard-header-offset, 80px)',
        height: 'calc(100dvh - var(--dashboard-header-offset, 80px))',
      }}
    >
      <SkaterOrbitalCanvas
        skaters={nearbyUsers}
        pendingUsernames={pendingChallengeUsernames}
        saving={saving}
        isRefreshing={loadingNearbyUsers}
        canvasError={nearbyUsersError}
        notice={error || success ? { message: error || success, isError: Boolean(error) } : null}
        onRefresh={() => void loadNearbyUsers()}
        onChallenge={createGame}
      />
    </main>
  );
}

function userName(user: PublicUser) {
  return user.name || user.username || 'Skater';
}

function isResponse(value: unknown): value is { success?: boolean; data?: unknown; error?: unknown } {
  return Boolean(value && typeof value === 'object' && 'success' in value);
}

function getData(response: { data?: unknown }): Record<string, unknown> {
  return response.data && typeof response.data === 'object'
    ? response.data as Record<string, unknown>
    : {};
}

function getError(response: unknown) {
  if (!response || typeof response !== 'object' || !('error' in response)) return '';
  const error = response.error;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return '';
}
