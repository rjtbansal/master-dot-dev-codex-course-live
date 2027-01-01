import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import pg from 'pg';
import { z } from 'zod';

const connectionString = process.env.DATABASE_URL ?? 'postgres://auction:auction@localhost:55432/auction_part_3';

const categorySchema = z.enum(['GPUs', 'CPUs', 'Memory', 'Chassis', 'Networking', 'Cooling']);
const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: categorySchema.optional(),
});
const slugParamsSchema = z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) });
const createAuctionSchema = z.object({
  userId: z.number().int().positive().max(2_147_483_647),
  title: z.string().trim().min(3).max(120),
  category: categorySchema,
  description: z.string().trim().min(10).max(4000),
  condition: z.string().trim().min(2).max(100),
  location: z.string().trim().min(2).max(100),
  startingPriceCents: z.number().int().positive().max(2_147_483_647),
  endsAt: z.iso.datetime({ offset: true }),
});
const createBidSchema = z.object({
  userId: z.number().int().positive().max(2_147_483_647),
  amountCents: z.number().int().positive().max(2_147_483_647),
});

const artByCategory = {
  GPUs: 'gpu',
  CPUs: 'cpu',
  Memory: 'memory',
  Chassis: 'chassis',
  Networking: 'switch',
  Cooling: 'cooling',
} as const;

function auctionSlug(title: string): string {
  const prefix = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 62).replace(/-+$/, '');
  return `${prefix || 'auction'}-${randomUUID()}`;
}

type AuctionRow = {
  auction_id: string;
  slug: string;
  title: string;
  kicker: string;
  category: string;
  art: string;
  current_price_cents: number;
  starting_price_cents: number;
  bid_count: number;
  current_bidder: string | null;
  ends_at: Date;
  seller_id: number;
  seller_display_name: string;
  seller_handle: string;
  location: string;
  condition: string;
  description: string;
  specs: Array<[string, string]>;
};

type Bid = {
  id: string;
  amountCents: number;
  createdAt: string;
  bidder: { id: number; displayName: string; handle: string };
};

type BidResult =
  | { status: 201; body: Bid }
  | { status: 400 | 404; body: { error: string } }
  | { status: 409; body: {
    code: 'SELF_BID' | 'AUCTION_CLOSED' | 'BID_TOO_LOW';
    error: string;
    currentPriceCents: number;
    minimumBidCents: number;
    endsAt: string;
  } };

const auctionSelect = `
  SELECT a.id::text AS auction_id, a.slug, a.title, a.kicker, a.category, a.art,
    a.starting_price_cents,
    COALESCE(top_bid.amount_cents, a.starting_price_cents)::int AS current_price_cents,
    COALESCE(bid_totals.bid_count, 0)::int AS bid_count,
    top_bid.bidder_handle AS current_bidder,
    a.ends_at, a.location, a.condition, a.description, a.specs,
    seller.id AS seller_id, seller.display_name AS seller_display_name,
    seller.handle AS seller_handle
  FROM auctions a
  JOIN users seller ON seller.id = a.seller_user_id
  LEFT JOIN LATERAL (
    SELECT b.amount_cents, bidder.handle AS bidder_handle
    FROM bids b
    JOIN users bidder ON bidder.id = b.bidder_user_id
    WHERE b.auction_id = a.id
    ORDER BY b.amount_cents DESC, b.created_at ASC, b.id ASC
    LIMIT 1
  ) top_bid ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS bid_count FROM bids b WHERE b.auction_id = a.id
  ) bid_totals ON true`;

function toAuction(row: AuctionRow, serverNow: string) {
  return {
    slug: row.slug,
    title: row.title,
    kicker: row.kicker,
    category: row.category,
    art: row.art,
    currentPriceCents: row.current_price_cents,
    startingPriceCents: row.starting_price_cents,
    bidCount: row.bid_count,
    currentBidder: row.current_bidder,
    endsAt: row.ends_at.toISOString(),
    serverNow,
    seller: {
      id: row.seller_id,
      displayName: row.seller_display_name,
      handle: row.seller_handle,
    },
    location: row.location,
    condition: row.condition,
    description: row.description,
    specs: row.specs,
  };
}

type Clock = () => number;

async function placeBid(
  client: pg.PoolClient, slug: string, bid: z.infer<typeof createBidSchema>, now: Clock,
): Promise<BidResult> {
  // Serialize bid decisions for this auction before reading its latest accepted bid.
  const auctionResult = await client.query<{
    id: string;
    seller_user_id: number;
    starting_price_cents: number;
    ends_at: Date;
  }>(
    `SELECT id::text, seller_user_id, starting_price_cents, ends_at
     FROM auctions WHERE slug = $1 FOR UPDATE`,
    [slug],
  );
  const auction = auctionResult.rows[0];
  if (!auction) return { status: 404, body: { error: 'Auction not found' } };

  const bidderResult = await client.query<{ id: number; display_name: string; handle: string }>(
    'SELECT id, display_name, handle FROM users WHERE id = $1', [bid.userId],
  );
  const bidder = bidderResult.rows[0];
  if (!bidder) return { status: 400, body: { error: 'Unknown active user' } };
  // This separate statement sees bids committed by any earlier lock holder.
  const current = await client.query<{ highest_bid_cents: number | null }>(
    'SELECT max(amount_cents)::int AS highest_bid_cents FROM bids WHERE auction_id = $1',
    [auction.id],
  );
  const highest = current.rows[0].highest_bid_cents;
  const decidedAt = new Date(now());
  const prices = {
    currentPriceCents: highest ?? auction.starting_price_cents,
    minimumBidCents: highest === null ? auction.starting_price_cents : highest + 100,
    endsAt: auction.ends_at.toISOString(),
  };
  if (auction.seller_user_id === bidder.id) {
    return { status: 409, body: { ...prices, code: 'SELF_BID', error: 'Sellers cannot bid on their own auctions' } };
  }
  const closed: BidResult = {
    status: 409, body: { ...prices, code: 'AUCTION_CLOSED', error: 'This auction has ended' },
  };
  if (decidedAt >= auction.ends_at) return closed;
  if (bid.amountCents < prices.minimumBidCents) {
    return {
      status: 409,
      body: {
        ...prices, code: 'BID_TOO_LOW',
        error: highest === null ? 'Bid must meet the starting price' : 'Bid must be at least $1 above the highest bid',
      },
    };
  }

  const inserted = await client.query<{ id: string; amount_cents: number; created_at: Date }>(
    `INSERT INTO bids (auction_id, bidder_user_id, amount_cents, created_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id::text, amount_cents, created_at`,
    [auction.id, bidder.id, bid.amountCents, decidedAt],
  );
  const row = inserted.rows[0];

  return {
    status: 201,
    body: {
      id: row.id, amountCents: row.amount_cents, createdAt: row.created_at.toISOString(),
      bidder: { id: bidder.id, displayName: bidder.display_name, handle: bidder.handle },
    },
  };
}

export function buildApp(now: Clock = Date.now) {
  const app = Fastify({ logger: true, requestIdHeader: 'x-request-id' });
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 1000 });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.get('/api/health', async (request, reply) => {
    try {
      await pool.query('SELECT 1');
      return { ok: true, db: 'ok', requestId: request.id };
    } catch (error) {
      request.log.error({ err: error }, 'database health check failed');
      return reply.code(503).send({ ok: false, db: 'down', requestId: request.id });
    }
  });

  app.get('/api/users', async () => {
    const result = await pool.query<{ id: number; display_name: string; handle: string }>(
      'SELECT id, display_name, handle FROM users ORDER BY id',
    );
    return result.rows.map((user) => ({
      id: user.id,
      displayName: user.display_name,
      handle: user.handle,
    }));
  });

  app.get('/api/auctions', async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid auction search query' });
    }

    const query = parsed.data.q ?? '';
    const result = await pool.query<AuctionRow>(
      `${auctionSelect}
       WHERE ($1 = '' OR strpos(lower(concat_ws(' ', a.title, a.kicker, a.category)), lower($1)) > 0)
         AND ($2::text IS NULL OR a.category = $2)
       ORDER BY a.ends_at ASC, a.id ASC`,
      [query, parsed.data.category ?? null],
    );
    const serverNow = new Date(now()).toISOString();
    return result.rows.map(row => toAuction(row, serverNow));
  });

  app.get('/api/auctions/:slug', async (request, reply) => {
    const parsed = slugParamsSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid auction slug' });
    }

    const serverNow = new Date(now()).toISOString();
    // A bid decided before closing can still be committing. Wait for its lock
    // before taking the final history snapshot in a fresh statement.
    await pool.query(
      'SELECT id FROM auctions WHERE slug = $1 AND ends_at <= $2 FOR SHARE',
      [parsed.data.slug, serverNow],
    );
    const result = await pool.query<AuctionRow & { bid_history: Bid[] }>(
      `WITH selected AS (${auctionSelect} WHERE a.slug = $1)
       SELECT selected.*, COALESCE((
         SELECT json_agg(json_build_object(
           'id', b.id::text, 'amountCents', b.amount_cents, 'createdAt', b.created_at,
           'bidder', json_build_object('id', u.id, 'displayName', u.display_name, 'handle', u.handle)
         ) ORDER BY b.created_at DESC, b.id DESC)
         FROM bids b JOIN users u ON u.id = b.bidder_user_id
         WHERE b.auction_id = selected.auction_id::bigint
       ), '[]'::json) AS bid_history FROM selected`,
      [parsed.data.slug],
    );
    if (!result.rows[0]) {
      return reply.code(404).send({ error: 'Auction not found' });
    }
    return { ...toAuction(result.rows[0], serverNow), bidHistory: result.rows[0].bid_history };
  });

  app.post('/api/auctions', async (request, reply) => {
    const parsed = createAuctionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid auction',
        fields: z.flattenError(parsed.error).fieldErrors,
      });
    }

    const auction = parsed.data;
    const publishedAt = new Date(now());
    if (Date.parse(auction.endsAt) <= publishedAt.getTime()) {
      return reply.code(400).send({ error: 'Closing time must be in the future' });
    }
    const slug = auctionSlug(auction.title);
    const result = await pool.query<{ slug: string }>(
      `INSERT INTO auctions (
         slug, seller_user_id, title, kicker, category, art, starting_price_cents,
         ends_at, location, condition, description, created_at
       )
       SELECT $1, u.id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $12
       FROM users u WHERE u.id = $11
       RETURNING slug`,
      [slug, auction.title, `Fresh listing from ${auction.location}`, auction.category,
        artByCategory[auction.category], auction.startingPriceCents, auction.endsAt,
        auction.location, auction.condition, auction.description, auction.userId, publishedAt],
    );
    if (!result.rows[0]) {
      return reply.code(400).send({ error: 'Select a valid seller and a future closing time' });
    }
    return reply.code(201).send({ slug: result.rows[0].slug });
  });

  app.post('/api/auctions/:slug/bids', async (request, reply) => {
    const params = slugParamsSchema.safeParse(request.params);
    const body = createBidSchema.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'Invalid bid' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const result = await placeBid(client, params.data.slug, body.data, now);
      await client.query('COMMIT');
      return reply.code(result.status).send(result.body);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  app.addHook('onClose', async () => pool.end());
  return app;
}
