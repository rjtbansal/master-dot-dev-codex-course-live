import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';

const app = buildApp();
afterAll(() => app.close());

describe('marketplace read API', () => {
  it('reports a healthy database', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, db: 'ok' });
  });

  it('lists the ten seeded users', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/users' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toHaveLength(10);
    expect(response.json()[0]).toEqual({ id: 1, displayName: 'Avery Chen', handle: 'avery' });
  });

  it('lists all seeded auctions and searches the database-backed catalog', async () => {
    const allResponse = await app.inject({ method: 'GET', url: '/api/auctions' });
    expect(allResponse.statusCode).toBe(200);
    const slugs = allResponse.json().map((auction: { slug: string }) => auction.slug);
    expect(slugs).toEqual(expect.arrayContaining([
      'nvidia-h100-sxm-80gb',
      'amd-epyc-9654',
      'one-point-five-tb-ddr5-ecc',
      'supermicro-4u-gpu-chassis',
      'quantum-2-400g-switch',
      'direct-to-chip-cooling-loop',
    ]));

    const searchResponse = await app.inject({ method: 'GET', url: '/api/auctions?q=memory' });
    expect(searchResponse.statusCode).toBe(200);
    expect(searchResponse.json()).toEqual(expect.arrayContaining([expect.objectContaining({
      slug: 'one-point-five-tb-ddr5-ecc',
      startingPriceCents: 689000,
    })]));
  });

  it('returns auction details by slug', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/auctions/nvidia-h100-sxm-80gb',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      title: 'NVIDIA H100 SXM 80GB',
      seller: { id: 1, displayName: 'Avery Chen', handle: 'avery' },
    });
  });

  it('supports category filters and rejects invalid query parameters', async () => {
    const filtered = await app.inject({ method: 'GET', url: '/api/auctions?q=H100&category=GPUs' });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.json()).toEqual(expect.arrayContaining([expect.objectContaining({ slug: 'nvidia-h100-sxm-80gb' })]));

    const invalid = await app.inject({ method: 'GET', url: '/api/auctions?category=unknown' });
    expect(invalid.statusCode).toBe(400);
    const missing = await app.inject({ method: 'GET', url: '/api/auctions/not-a-real-auction' });
    expect(missing.statusCode).toBe(404);
  });
});

describe('bidding API', () => {
  it.each([
    { first: 10100, second: 10500, history: [10500, 10100] },
    { first: 10500, second: 10100, history: [10500] },
  ])('serializes queued offers in lock order ($first then $second)', async ({ first, second, history }) => {
    const title = `Vitest lock order ${randomUUID()}`;
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://auction:auction@localhost:55432/auction_part_3' });
    await client.connect();
    try {
      const created = await app.inject({ method: 'POST', url: '/api/auctions', payload: {
        userId: 1, title, category: 'GPUs', description: 'Competition between two bidders.',
        condition: 'Used', location: 'Toronto', startingPriceCents: 10000,
        endsAt: new Date(Date.now() + 3600000).toISOString(),
      } });
      const { slug } = created.json<{ slug: string }>();
      const submit = (userId: number, amountCents: number) => app.inject({
        method: 'POST', url: `/api/auctions/${slug}/bids`, payload: { userId, amountCents },
      });
      await client.query('BEGIN');
      await client.query('SELECT id FROM auctions WHERE slug = $1 FOR UPDATE', [slug]);
      const earlier = submit(2, first);
      // Wait for the first request to queue before starting the second.
      const waitForQueue = (count: number) => expect.poll(async () => {
        await client.query('SELECT pg_stat_clear_snapshot()');
        const result = await client.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM auctions WHERE slug = $1 FOR UPDATE%'`);
        return result.rows[0].waiting;
      }, { timeout: 1500 }).toBe(count);
      await waitForQueue(1);
      const later = submit(3, second);
      await waitForQueue(2);
      await client.query('COMMIT');
      const responses = await Promise.all([earlier, later]);
      expect(responses.map(r => r.statusCode)).toEqual([201, history.length === 2 ? 201 : 409]);
      const detail = await app.inject({ method: 'GET', url: `/api/auctions/${slug}` });
      expect(detail.json().bidHistory.map((bid: { amountCents: number }) => bid.amountCents)).toEqual(history);
    } finally {
      await client.query('ROLLBACK');
      await client.query('DELETE FROM auctions WHERE title = $1', [title]);
      await client.end();
    }
  });

  it('enforces minimums, sellers and deadlines and serializes competing bids', async () => {
    const deadline = Date.parse('2030-01-01T00:00:00.000Z');
    const now = vi.fn(() => deadline - 1);
    const timedApp = buildApp(now);
    const title = `Vitest bid target ${randomUUID()}`;
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://auction:auction@localhost:55432/auction_part_3' });
    await client.connect();
    try {
      const payload = {
        userId: 1, title, category: 'GPUs', description: 'Equipment for bidding integration verification.',
        condition: 'Bench tested', location: 'Toronto, ON', startingPriceCents: 10000,
        endsAt: new Date(deadline).toISOString(),
      };
      now.mockReturnValue(deadline);
      expect((await timedApp.inject({ method: 'POST', url: '/api/auctions', payload })).statusCode).toBe(400);
      now.mockReturnValue(deadline - 1);
      const create = await timedApp.inject({ method: 'POST', url: '/api/auctions', payload });
      expect(create.statusCode).toBe(201);
      const { slug } = create.json<{ slug: string }>();
      const bid = (userId: number, amountCents: number) => timedApp.inject({
        method: 'POST', url: `/api/auctions/${slug}/bids`, payload: { userId, amountCents },
      });

      expect((await bid(1, 10000)).json()).toMatchObject({ code: 'SELF_BID' });
      expect((await bid(99999, 10000)).statusCode).toBe(400);
      expect((await bid(2, 10000.5)).statusCode).toBe(400);
      const low = await bid(2, 9999);
      expect(low.statusCode).toBe(409);
      expect(low.json()).toMatchObject({ minimumBidCents: 10000 });

      now.mockClear();
      const first = await bid(2, 10000);
      expect(now).toHaveBeenCalledTimes(1);
      expect(first.json().createdAt).toBe(new Date(deadline - 1).toISOString());
      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({ amountCents: 10000, bidder: { id: 2 } });
      const selfIncrease = await bid(2, 10100);
      expect(selfIncrease.statusCode).toBe(201);

      const simultaneous = await Promise.all([bid(3, 10200), bid(4, 10200)]);
      expect(simultaneous.map((response) => response.statusCode).sort()).toEqual([201, 409]);
      const winner = simultaneous.find((response) => response.statusCode === 201)!;
      const winnerId = winner.json<{ bidder: { id: number } }>().bidder.id;
      const rejected = simultaneous.find((response) => response.statusCode === 409)!;
      expect(rejected.json()).toMatchObject({
        code: 'BID_TOO_LOW', currentPriceCents: 10200, minimumBidCents: 10300, endsAt: expect.any(String),
      });

      const detail = await timedApp.inject({ method: 'GET', url: `/api/auctions/${slug}` });
      expect(detail.json()).toMatchObject({
        currentPriceCents: 10200, bidCount: 3,
        bidHistory: [
          { amountCents: 10200, bidder: { id: winnerId }, createdAt: expect.any(String) },
          { amountCents: 10100, bidder: { id: 2 }, createdAt: expect.any(String) },
          { amountCents: 10000, bidder: { id: 2 }, createdAt: expect.any(String) },
        ],
      });
      expect(detail.json().currentBidder).toBe(winner.json().bidder.handle);

      expect(detail.json().serverNow).toBe(new Date(deadline - 1).toISOString());
      expect(Date.parse(detail.json().bidHistory[2].createdAt)).toBe(deadline - 1);
      await client.query('BEGIN');
      await client.query('SELECT id FROM auctions WHERE slug = $1 FOR UPDATE', [slug]);
      now.mockClear();
      const waitingBid = bid(5, 10200);
      await expect.poll(async () => {
        await client.query('SELECT pg_stat_clear_snapshot()');
        const result = await client.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM auctions WHERE slug = $1 FOR UPDATE%'`);
        return result.rows[0].waiting;
      }, { timeout: 1500 }).toBe(1);
      expect(now).not.toHaveBeenCalled();
      now.mockReturnValue(deadline);
      await client.query('COMMIT');
      const late = await waitingBid;
      expect(late.statusCode).toBe(409);
      expect(late.json()).toMatchObject({ code: 'AUCTION_CLOSED', error: 'This auction has ended' });
      expect(now).toHaveBeenCalledTimes(1);
      now.mockReturnValue(deadline + 1);
      expect((await bid(5, 10300)).json().code).toBe('AUCTION_CLOSED');
      const ended = await timedApp.inject({ method: 'GET', url: `/api/auctions/${slug}` });
      expect(ended.json()).toMatchObject({ currentPriceCents: 10200, bidCount: 3 });
      expect(Date.parse(ended.json().serverNow)).toBeGreaterThanOrEqual(Date.parse(ended.json().endsAt));
    } finally {
      await client.query('ROLLBACK');
      await client.query('DELETE FROM auctions WHERE title = $1', [title]);
      await client.end();
      await timedApp.close();
    }
  });
});

describe('auction publishing API', () => {
  it('rejects invalid auctions and publishes unique listings for the active seller', async () => {
    const title = `Vitest accelerator with a long equipment name for URL verification ${randomUUID()}`;
    const endsAt = new Date(Date.now() + 3_600_000).toISOString();
    const payload = {
      userId: 10,
      title,
      category: 'GPUs',
      description: 'Tested under sustained accelerator load.',
      condition: 'Used · Fully tested',
      location: 'Madison, WI',
      startingPriceCents: 125009,
      endsAt,
    };

    try {
      for (const invalidFields of [
        { endsAt: '2020-01-01T00:00:00.000Z' },
        { startingPriceCents: 0 },
        { startingPriceCents: 1250.5 },
        { userId: 99999 },
        { title: '  ' },
        { category: 'Other' },
      ]) {
        const response = await app.inject({ method: 'POST', url: '/api/auctions', payload: { ...payload, ...invalidFields } });
        expect(response.statusCode).toBe(400);
      }

      const responses = await Promise.all([
        app.inject({ method: 'POST', url: '/api/auctions', payload }),
        app.inject({ method: 'POST', url: '/api/auctions', payload }),
      ]);
      expect(responses.map((response) => response.statusCode)).toEqual([201, 201]);
      const slugs = responses.map((response) => response.json<{ slug: string }>().slug);
      expect(new Set(slugs).size).toBe(2);
      expect(slugs.every((slug) => slug.length <= 100)).toBe(true);

      const detail = await app.inject({ method: 'GET', url: `/api/auctions/${slugs[0]}` });
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({
        title, art: 'gpu', currentPriceCents: 125009, endsAt, bidCount: 0,
        seller: { id: 10, displayName: 'Marcus Green' }, specs: [],
      });
      const results = await app.inject({ method: 'GET', url: `/api/auctions?q=${encodeURIComponent(title.slice(-36))}` });
      expect(results.json().map((item: { slug: string }) => item.slug)).toEqual(expect.arrayContaining(slugs));
      expect(results.json()).toHaveLength(2);
    } finally {
      const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://auction:auction@localhost:55432/auction_part_3' });
      await client.connect();
      try {
        await client.query('DELETE FROM auctions WHERE title = $1', [title]);
      } finally {
        await client.end();
      }
    }
  });
});
