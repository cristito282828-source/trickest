import { NextRequest } from 'next/server';
import { getServerSession } from 'next-auth';
import { SkateGameStatus } from '@prisma/client';
import prisma from '@/app/lib/prisma';
import { authOptions } from '@/lib/auth';
import { errorResponse, successResponse } from '@/lib/validation';
import {
  calculateDistanceMeters,
  hasFreshSkateGameLocation,
  skateGameRadiusMeters,
} from '@/lib/skate-games';

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return errorResponse('UNAUTHORIZED', 'Not authenticated', 401);

    const challenger = await prisma.user.findUnique({
      where: { email },
      select: { latitude: true, longitude: true, showOnMap: true, locationUpdatedAt: true },
    });
    if (!challenger?.showOnMap || challenger.latitude === null || challenger.longitude === null ||
        !hasFreshSkateGameLocation(challenger.locationUpdatedAt)) {
      return errorResponse('LOCATION_REQUIRED', 'Enable location sharing and refresh your location before searching', 400);
    }

    const query = request.nextUrl.searchParams.get('q')?.trim() || '';
    if (query.length === 1) return successResponse({ users: [] });

    const latitudeDelta = skateGameRadiusMeters / 111_320;
    const longitudeDelta = latitudeDelta / Math.max(Math.cos(challenger.latitude * Math.PI / 180), 0.01);
    const users = await prisma.user.findMany({
      where: {
        email: { not: email },
        isActive: true,
        profileStatus: 'complete',
        showOnMap: true,
        locationUpdatedAt: { gte: new Date(Date.now() - 5 * 60_000) },
        latitude: { gte: challenger.latitude - latitudeDelta, lte: challenger.latitude + latitudeDelta },
        longitude: { gte: challenger.longitude - longitudeDelta, lte: challenger.longitude + longitudeDelta },
        ...(query.length >= 2 && {
          OR: [
            { username: { contains: query, mode: 'insensitive' as const } },
            { name: { contains: query, mode: 'insensitive' as const } },
          ],
        }),
      },
      select: {
        email: true,
        username: true,
        name: true,
        photo: true,
        role: true,
        latitude: true,
        longitude: true,
        locationUpdatedAt: true,
      },
      orderBy: { username: 'asc' },
    });
    const nearbyUsers = users.flatMap((user) => {
      if (!user.username || user.latitude === null || user.longitude === null ||
          !hasFreshSkateGameLocation(user.locationUpdatedAt)) return [];
      const distance = calculateDistanceMeters(challenger.latitude!, challenger.longitude!, user.latitude, user.longitude);
      if (distance > skateGameRadiusMeters) return [];
      return [{
        distance,
        email: user.email,
        user: {
          username: user.username,
          name: user.name,
          photo: user.photo,
          role: user.role,
          distanceMeters: Math.round(distance / 10) * 10,
        },
      }];
    }).sort((first, second) => first.distance - second.distance);
    const nearbyEmails = Array.from(new Set(nearbyUsers.map(({ email }) => email)));
    const activeGames = nearbyEmails.length
      ? await prisma.skateGame.findMany({
        where: {
          status: {
            in: [
              SkateGameStatus.PENDING_ACCEPTANCE,
              SkateGameStatus.AWAITING_JUDGE,
              SkateGameStatus.AWAITING_JUDGE_APPROVAL,
              SkateGameStatus.READY,
              SkateGameStatus.IN_PROGRESS,
              SkateGameStatus.AWAITING_REPORT,
            ],
          },
          OR: [
            { challengerId: { in: nearbyEmails } },
            { opponentId: { in: nearbyEmails } },
            { judgeId: { in: nearbyEmails } },
          ],
        },
        select: {
          challengerId: true,
          opponentId: true,
          judgeId: true,
          status: true,
        },
      })
      : [];
    const availabilityByEmail = new Map<string, 'pending' | 'occupied'>();
    const occupiedStatuses = new Set<SkateGameStatus>([
      SkateGameStatus.READY,
      SkateGameStatus.IN_PROGRESS,
      SkateGameStatus.AWAITING_REPORT,
    ]);
    for (const game of activeGames) {
      const availability = occupiedStatuses.has(game.status)
        ? 'occupied'
        : 'pending';
      for (const participantEmail of [game.challengerId, game.opponentId, game.judgeId]) {
        if (participantEmail && (availability === 'occupied' || availabilityByEmail.get(participantEmail) !== 'occupied')) {
          availabilityByEmail.set(participantEmail, availability);
        }
      }
    }
    return successResponse({
      users: nearbyUsers.map(({ email, user }) => ({
        ...user,
        availability: availabilityByEmail.get(email) ?? 'available',
      })),
      radiusMeters: skateGameRadiusMeters,
    });
  } catch (error) {
    console.error('[API /skate-games/users] GET error:', error);
    return errorResponse('INTERNAL_ERROR', 'Could not search users', 500);
  }
}
