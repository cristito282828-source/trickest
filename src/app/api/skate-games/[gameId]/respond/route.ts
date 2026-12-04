import { getServerSession } from 'next-auth';
import { SkateGameStatus } from '@prisma/client';
import prisma from '@/app/lib/prisma';
import { authOptions } from '@/lib/auth';
import { errorResponse, successResponse } from '@/lib/validation';
import {
  areSkateGameParticipantsNearby,
  hasCurrentSharedSkateGameLocation,
  isEligibleSkateGameJudge,
  parsePositiveInteger,
  skateGameLocationFreshnessMs,
  skateGameRadiusMeters,
} from '@/lib/skate-games';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ gameId: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return errorResponse('UNAUTHORIZED', 'Not authenticated', 401);

    const { gameId: rawGameId } = await params;
    const gameId = parsePositiveInteger(rawGameId);
    if (!gameId) return errorResponse('INVALID_ID', 'Invalid game ID', 400);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse('INVALID_BODY', 'Request body must be valid JSON', 400);
    }
    if (!body || typeof body !== 'object' || !('accept' in body) || typeof body.accept !== 'boolean') {
      return errorResponse('INVALID_RESPONSE', 'An accept decision is required', 400);
    }

    const game = await prisma.skateGame.findUnique({ where: { id: gameId } });
    if (!game || (
      game.status !== SkateGameStatus.PENDING_ACCEPTANCE &&
      game.status !== SkateGameStatus.AWAITING_JUDGE &&
      game.status !== SkateGameStatus.AWAITING_JUDGE_APPROVAL
    )) {
      return errorResponse('GAME_NOT_OPEN', 'This game is no longer awaiting acceptance', 409);
    }
    const isChallenger = email === game.challengerId;
    const isOpponent = email === game.opponentId;
    const isAssignedJudge = email === game.judgeId;
    if (!isChallenger && !isOpponent && !isAssignedJudge) {
      return errorResponse('FORBIDDEN', 'You are not invited to this game', 403);
    }
    if (game.status === SkateGameStatus.AWAITING_JUDGE_APPROVAL) {
      const assignedJudgeId = game.judgeId;
      if (!assignedJudgeId) {
        return errorResponse('GAME_NO_LONGER_OPEN', 'This game no longer has a judge to approve', 409);
      }
      if (!isChallenger && !isOpponent) {
        return errorResponse('FORBIDDEN', 'Only the players can approve the volunteer judge', 403);
      }

      if (!body.accept) {
        const requeued = await prisma.$transaction(async (transaction) => {
          const result = await transaction.skateGame.updateMany({
            where: {
              id: gameId,
              status: SkateGameStatus.AWAITING_JUDGE_APPROVAL,
              judgeId: assignedJudgeId,
            },
            data: {
              status: SkateGameStatus.AWAITING_JUDGE,
              judgeId: null,
              judgeAcceptedAt: null,
              challengerJudgeAcceptedAt: null,
              opponentJudgeAcceptedAt: null,
              startedAt: null,
            },
          });
          if (!result.count) return false;
          await transaction.notification.createMany({
            data: [
              { userId: game.challengerId, type: 'skate_game_judge_requeue' },
              { userId: game.opponentId, type: 'skate_game_judge_requeue' },
              { userId: assignedJudgeId, type: 'skate_game_judge_rejected' },
            ].map(({ userId, type }) => ({
              userId,
              type,
              title: type === 'skate_game_judge_rejected'
                ? 'Judge not approved'
                : 'Choose another Game of Skate judge',
              message: type === 'skate_game_judge_rejected'
                ? 'A player did not approve the match. The game is looking for another judge.'
                : 'A player did not approve the volunteer judge. Another judge can volunteer.',
              link: '/dashboard/skate-games',
              metadata: { gameId },
            })),
          });
          return true;
        });
        if (!requeued) return errorResponse('GAME_NO_LONGER_OPEN', 'The judge approval has already changed', 409);
        return successResponse({ status: SkateGameStatus.AWAITING_JUDGE, judgeRejected: true });
      }

      const approval = await prisma.$transaction(async (transaction) => {
        const accepted = await transaction.skateGame.updateMany({
          where: {
            id: gameId,
            status: SkateGameStatus.AWAITING_JUDGE_APPROVAL,
            judgeId: assignedJudgeId,
            ...(isChallenger
              ? { challengerJudgeAcceptedAt: null }
              : { opponentJudgeAcceptedAt: null }),
          },
          data: isChallenger
            ? { challengerJudgeAcceptedAt: new Date() }
            : { opponentJudgeAcceptedAt: new Date() },
        });
        if (!accepted.count) return null;

        const current = await transaction.skateGame.findUniqueOrThrow({
          where: { id: gameId },
          select: {
            challengerJudgeAcceptedAt: true,
            opponentJudgeAcceptedAt: true,
          },
        });
        const bothApproved = Boolean(
          current.challengerJudgeAcceptedAt && current.opponentJudgeAcceptedAt
        );
        if (bothApproved) {
          const started = await transaction.skateGame.updateMany({
            where: {
              id: gameId,
              status: SkateGameStatus.AWAITING_JUDGE_APPROVAL,
              judgeId: assignedJudgeId,
            },
            data: {
              status: SkateGameStatus.IN_PROGRESS,
              startedAt: new Date(),
            },
          });
          if (!started.count) return null;
        }

        await transaction.notification.createMany({
          data: [game.challengerId, game.opponentId, assignedJudgeId]
            .filter((userId) => userId !== email)
            .map((userId) => {
              const isPlayer = userId === game.challengerId || userId === game.opponentId;
              const type = bothApproved
                ? 'skate_game_ready'
                : isPlayer ? 'skate_game_judge_approval' : 'skate_game_judge_update';
              return {
                userId,
                type,
                title: bothApproved ? 'Game of Skate is ready' : 'Game of Skate judge approval',
                message: bothApproved
                  ? 'Both players approved the judge. The game is ready to play.'
                  : 'A player approved the volunteer judge. Waiting for the other player.',
                link: '/dashboard/skate-games',
                metadata: { gameId },
              };
            }),
        });
        return { status: bothApproved ? SkateGameStatus.IN_PROGRESS : SkateGameStatus.AWAITING_JUDGE_APPROVAL };
      });
      if (!approval) return errorResponse('GAME_NO_LONGER_OPEN', 'The judge approval has already changed', 409);
      return successResponse({ status: approval.status });
    }

    if (body.accept && game.status !== SkateGameStatus.PENDING_ACCEPTANCE) {
      return errorResponse('GAME_NO_LONGER_ACCEPTING', 'This game is no longer accepting responses', 409);
    }
    if (body.accept && !isOpponent && !isAssignedJudge) {
      return errorResponse('FORBIDDEN', 'Only invited participants can accept this game', 403);
    }
    if (!body.accept) {
      const cancelled = await prisma.$transaction(async (transaction) => {
        const result = await transaction.skateGame.updateMany({
          where: {
            id: gameId,
            status: { in: [SkateGameStatus.PENDING_ACCEPTANCE, SkateGameStatus.AWAITING_JUDGE] },
          },
          data: { status: SkateGameStatus.CANCELLED },
        });
        if (!result.count) return false;
        const recipients = [game.challengerId, game.opponentId, game.judgeId]
          .filter((userId): userId is string => Boolean(userId && userId !== email));
        await transaction.notification.createMany({
          data: recipients.map((userId) => ({
            userId,
            type: 'skate_game_cancelled',
            title: 'Game of Skate cancelled',
            message: 'A participant declined or cancelled the game invitation.',
            link: '/dashboard/skate-games',
          })),
        });
        return true;
      });
      if (!cancelled) return errorResponse('GAME_NOT_OPEN', 'This game is no longer awaiting acceptance', 409);
      return successResponse({ status: SkateGameStatus.CANCELLED });
    }

    const acceptedAt = new Date();
    const updated = await prisma.$transaction(async (transaction) => {
      const accepted = await transaction.skateGame.updateMany({
        where: { id: gameId, status: SkateGameStatus.PENDING_ACCEPTANCE },
        data: {
          ...(email === game.opponentId ? { opponentAcceptedAt: acceptedAt } : {}),
          ...(email === game.judgeId ? { judgeAcceptedAt: acceptedAt } : {}),
        },
      });
      if (!accepted.count) return null;
      const acceptances = await transaction.skateGame.findUniqueOrThrow({
        where: { id: gameId },
        select: { opponentAcceptedAt: true, judgeAcceptedAt: true, judgeId: true },
      });
      const status = acceptances.opponentAcceptedAt
        ? acceptances.judgeId
          ? acceptances.judgeAcceptedAt ? SkateGameStatus.IN_PROGRESS : SkateGameStatus.PENDING_ACCEPTANCE
          : SkateGameStatus.AWAITING_JUDGE
        : SkateGameStatus.PENDING_ACCEPTANCE;
      if (status === SkateGameStatus.IN_PROGRESS) {
        await transaction.skateGame.update({
          where: { id: gameId },
          data: { status, startedAt: new Date() },
        });
      }
      const recipients = [game.challengerId, game.opponentId, game.judgeId]
        .filter((id): id is string => Boolean(id && id !== email));
      await transaction.notification.createMany({
        data: recipients.map((userId) => ({
          userId,
          type: 'skate_game_response',
          title: 'Game of Skate invitation update',
          message: status === SkateGameStatus.IN_PROGRESS
            ? 'All participants accepted. Your game is ready to play.'
            : 'A participant accepted the Game of Skate invitation.',
          link: '/dashboard/skate-games',
        })),
      });
      if (status === SkateGameStatus.AWAITING_JUDGE) {
        const playerLocations = await transaction.user.findMany({
          where: { email: { in: [game.challengerId, game.opponentId] } },
          select: {
            email: true,
            latitude: true,
            longitude: true,
            showOnMap: true,
            locationUpdatedAt: true,
          },
        });
        const locationsByEmail = new Map(playerLocations.map((user) => [user.email, user]));
        const challenger = locationsByEmail.get(game.challengerId);
        const opponent = locationsByEmail.get(game.opponentId);
        let nearbyCandidates: Array<{
          email: string;
          role: string;
          isActive: boolean;
          profileStatus: string;
          latitude: number | null;
          longitude: number | null;
          showOnMap: boolean;
          locationUpdatedAt: Date | null;
        }> = [];
        if (hasCurrentSharedSkateGameLocation(challenger) && hasCurrentSharedSkateGameLocation(opponent)) {
          const latitudeDelta = skateGameRadiusMeters / 111_320;
          const longitudeDelta = latitudeDelta / Math.max(
            Math.cos(challenger.latitude * Math.PI / 180),
            0.01
          );
          nearbyCandidates = await transaction.user.findMany({
            where: {
              email: { notIn: [game.challengerId, game.opponentId] },
              role: { in: ['skater', 'judge', 'admin'] },
              isActive: true,
              profileStatus: 'complete',
              showOnMap: true,
              locationUpdatedAt: { gte: new Date(Date.now() - skateGameLocationFreshnessMs) },
              latitude: {
                gte: challenger.latitude - latitudeDelta,
                lte: challenger.latitude + latitudeDelta,
              },
              longitude: {
                gte: challenger.longitude - longitudeDelta,
                lte: challenger.longitude + longitudeDelta,
              },
            },
            select: {
              email: true,
              role: true,
              isActive: true,
              profileStatus: true,
              latitude: true,
              longitude: true,
              showOnMap: true,
              locationUpdatedAt: true,
            },
          });
        }
        await transaction.notification.createMany({
          data: nearbyCandidates
            .filter((candidate) =>
              isEligibleSkateGameJudge(candidate) &&
              areSkateGameParticipantsNearby([challenger, opponent, candidate])
            )
            .map(({ email: candidateEmail }) => ({
              userId: candidateEmail,
              type: 'skate_game_judge_queue',
              title: 'Game of Skate needs a judge',
              message: 'A nearby Game of Skate is waiting for a volunteer judge.',
              link: '/dashboard/skate-games',
            })),
        });
      }
      return { status };
    });

    if (!updated) return errorResponse('GAME_NOT_OPEN', 'This game is no longer awaiting acceptance', 409);
    return successResponse({ status: updated.status });
  } catch (error) {
    console.error('[API /skate-games/[gameId]/respond] POST error:', error);
    return errorResponse('INTERNAL_ERROR', 'Could not save your response', 500);
  }
}
