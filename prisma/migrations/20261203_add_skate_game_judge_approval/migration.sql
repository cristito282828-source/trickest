ALTER TYPE "SkateGameStatus" ADD VALUE 'AWAITING_JUDGE_APPROVAL';

ALTER TABLE "SkateGame"
ADD COLUMN "challengerJudgeAcceptedAt" TIMESTAMP(3),
ADD COLUMN "opponentJudgeAcceptedAt" TIMESTAMP(3);
