export type ProductArtKind = 'gpu' | 'cpu' | 'memory' | 'chassis' | 'switch' | 'cooling';

export type DemoUser = {
  id: number;
  displayName: string;
  handle: string;
};

export const categories = ['GPUs', 'CPUs', 'Memory', 'Chassis', 'Networking', 'Cooling'] as const;

export type CreateAuctionInput = {
  userId: number;
  title: string;
  category: string;
  description: string;
  condition: string;
  location: string;
  startingPriceCents: number;
  endsAt: string;
};

export type AuctionItem = {
  slug: string;
  title: string;
  kicker: string;
  category: string;
  art: ProductArtKind;
  currentPriceCents: number;
  startingPriceCents: number;
  bidCount: number;
  currentBidder: string | null;
  endsAt: string;
  serverNow: string;
  seller: DemoUser;
  location: string;
  condition: string;
  description: string;
  specs: Array<[string, string]>;
};

export type Bid = {
  id: string;
  amountCents: number;
  createdAt: string;
  bidder: DemoUser;
};

export type AuctionDetail = AuctionItem & { bidHistory: Bid[] };

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json() as Promise<T>;
}

export function fetchAuctions(query = '', category = ''): Promise<AuctionItem[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  if (category) params.set('category', category);
  return getJson(`/api/auctions${params.size ? `?${params.toString()}` : ''}`);
}

export function fetchAuction(slug: string): Promise<AuctionDetail> {
  return getJson(`/api/auctions/${encodeURIComponent(slug)}`);
}

export type BidOutcome =
  | { kind: 'accepted'; bid: Bid }
  | { kind: 'conflict'; code: 'BID_TOO_LOW' | 'AUCTION_CLOSED' | 'SELF_BID'; error: string; minimumBidCents: number }
  | { kind: 'rejected'; error: string }
  | { kind: 'unconfirmed' };

export async function createBid(slug: string, userId: number, amountCents: number): Promise<BidOutcome> {
  try {
    const response = await fetch(`/api/auctions/${encodeURIComponent(slug)}/bids`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, amountCents }),
    });
    const body = await response.json();
    if (response.status === 201 && body.bidder?.handle && body.amountCents === amountCents) {
      return { kind: 'accepted', bid: body };
    }
    if (response.status === 409 && Number.isInteger(body.minimumBidCents)) {
      return { kind: 'conflict', code: body.code, error: body.error, minimumBidCents: body.minimumBidCents };
    }
    if (response.status >= 400 && response.status < 500) {
      return { kind: 'rejected', error: body.error ?? 'Bid rejected.' };
    }
  } catch {
    // A lost response can follow a committed bid.
  }
  return { kind: 'unconfirmed' };
}

export function fetchUsers(): Promise<DemoUser[]> {
  return getJson('/api/users');
}

export async function createAuction(input: CreateAuctionInput): Promise<{ slug: string }> {
  const response = await fetch('/api/auctions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await response.json() as { slug?: string; error?: string; fields?: Record<string, string[]> };
  if (!response.ok || !body.slug) {
    const fieldErrors = Object.entries(body.fields ?? {}).map(([field, messages]) => `${field}: ${messages.join(', ')}`);
    throw new Error(fieldErrors.length ? fieldErrors.join('. ') : body.error ?? `Request failed (${response.status})`);
  }
  return { slug: body.slug };
}

export const maxAmountCents = 2_147_483_647;

export function parseDollarsToCents(value: string): number | null {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [dollars, fraction = ''] = normalized.split('.');
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 && cents <= maxAmountCents ? cents : null;
}

export function formatCurrency(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function formatTimeLeft(endsAt: string, now = Date.now()): string {
  const remainingMinutes = Math.ceil((new Date(endsAt).getTime() - now) / 60_000);
  if (remainingMinutes <= 0) return 'Ended';
  const days = Math.floor(remainingMinutes / 1_440);
  const hours = Math.floor((remainingMinutes % 1_440) / 60);
  const minutes = remainingMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
