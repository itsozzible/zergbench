import { getBallot, postBallot } from '@/server/handlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = getBallot;
export const POST = postBallot;
