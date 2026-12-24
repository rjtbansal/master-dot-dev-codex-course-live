import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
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
    expect(searchResponse.json()).toHaveLength(1);
    expect(searchResponse.json()[0]).toMatchObject({
      slug: 'one-point-five-tb-ddr5-ecc',
      currentPriceCents: 689000,
      bidCount: 0,
    });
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
    expect(filtered.json()).toEqual([expect.objectContaining({ slug: 'nvidia-h100-sxm-80gb' })]);

    const invalid = await app.inject({ method: 'GET', url: '/api/auctions?category=unknown' });
    expect(invalid.statusCode).toBe(400);
    const missing = await app.inject({ method: 'GET', url: '/api/auctions/not-a-real-auction' });
    expect(missing.statusCode).toBe(404);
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
      const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://auction:auction@localhost:55432/auction_part_2' });
      await client.connect();
      try {
        await client.query('DELETE FROM auctions WHERE title = $1', [title]);
      } finally {
        await client.end();
      }
    }
  });
});
