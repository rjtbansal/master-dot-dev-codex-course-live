import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Page } from 'playwright';

import type { AuctionDetail, Bid } from '../web/src/catalog.js';

const base = 'http://localhost:5102';
const startingDollars = 100;
const auctionDurationMs = 30_000;
const users = [
  { id: 1, name: 'Avery Chen', role: 'Seller' },
  { id: 2, name: 'Maya Thompson', role: 'Bidder' },
  { id: 3, name: 'Theo Brooks', role: 'Bidder' },
  { id: 4, name: 'Priya Shah', role: 'Bidder' },
];
const browser = await chromium.launch({ channel: 'chrome', headless: false });

async function openWindow(index: number) {
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const session = await context.newCDPSession(page);
  const { windowId } = await session.send('Browser.getWindowForTarget');
  const screen = await page.evaluate(() => ({
    width: window.screen.availWidth, height: window.screen.availHeight,
    left: Number(Reflect.get(window.screen, 'availLeft') ?? 0),
    top: Number(Reflect.get(window.screen, 'availTop') ?? 0),
  }));
  const width = Math.floor(screen.width / 2);
  const height = Math.floor(screen.height / 2);
  const bounds = {
    left: screen.left + (index % 2) * width,
    top: screen.top + Math.floor(index / 2) * height,
    width,
    height,
  };
  await session.send('Browser.setWindowBounds', { windowId, bounds });
  return { page, windowId };
}

async function prepareParticipants() {
  const windows = await Promise.all(users.map((_, index) => openWindow(index)));
  assert.equal(new Set(windows.map(w => w.windowId)).size, users.length);

  const participants = await Promise.all(windows.map(async ({ page }, index) => {
    const user = users[index];
    await page.goto(base + (user.role === 'Seller' ? '/auctions/new' : '/'));
    await page.locator('#active-user').selectOption(String(user.id));
    await page.locator('.sign-in').filter({ hasText: user.name }).waitFor();
    await showIdentity({ page, user });
    return { page, user };
  }));
  const [seller, ...bidders] = participants;
  return { seller, bidders };
}

type Participant = { page: Page; user: typeof users[number] };

async function showIdentity({ page, user }: Participant) {
  await page.locator('.sign-in').filter({ hasText: user.name }).waitFor();
  await page.locator('#active-user').evaluate((select: HTMLSelectElement, sellerId) => {
    const tile = document.createElement('aside');
    tile.id = 'simulation-identity';
    Object.assign(tile.style, {
      position: 'fixed', top: '10px', right: '10px', zIndex: '9999',
      color: 'white', padding: '9px 14px', borderRadius: '10px',
      font: 'bold 15px/1.4 system-ui, sans-serif',
      boxShadow: '0 3px 12px #0003', pointerEvents: 'none',
    });
    document.body.append(tile);
    select.addEventListener('change', () => {
      const seller = Number(select.value) === sellerId;
      const name = select.selectedOptions[0].textContent?.split(' (@')[0];
      tile.textContent = `${name} · ${seller ? 'Seller' : 'Bidder'}`;
      tile.style.background = seller ? '#713f12' : '#173b64';
    });
    select.dispatchEvent(new Event('change'));
  }, users[0].id);
  const tile = page.locator('#simulation-identity');
  await tile.filter({ hasText: `${user.name} · ${user.role}` }).waitFor();
}

async function publishAuction(page: Page) {
  await page.getByLabel('Title', { exact: true }).fill('30-second bidding war ' + Date.now());
  await page.getByLabel('Description').fill('Three bidders competing for a test GPU.');
  await page.getByLabel('Item location').fill('Toronto, ON');
  await page.getByLabel('Starting price (USD)').fill(String(startingDollars));

  // Set the local closing time and submit in one browser task to preserve the bidding window.
  const deadline = await page.evaluate(duration => {
    const end = new Date(Math.ceil(Date.now() / 1000) * 1000 + duration);
    const local = new Date(end.getTime() - end.getTimezoneOffset() * 60000);
    const input = document.querySelector<HTMLInputElement>('[name=endsAt]')!;
    input.value = local.toISOString().slice(0, 19);
    input.form!.requestSubmit();
    return end.getTime();
  }, auctionDurationMs);

  await page.waitForURL('**/items/**');
  await page.getByText('Sellers cannot bid on their own auctions.').waitFor();
  const url = page.url();
  console.log('Auction', url);
  return { url, deadline, endpoint: url.replace('/items/', '/api/auctions/') };
}

type Auction = { url: string; deadline: number; endpoint: string };

// Hold each real POST until every bidder has submitted. A missing request fails the round.
async function synchronizeRequests(bidders: Participant[], endpoint: string) {
  const gate = Promise.withResolvers<void>();
  let arrivals = 0;
  let timer: ReturnType<typeof setTimeout>;
  await Promise.all(bidders.map(({ page }) => page.route(endpoint, async route => {
    if (arrivals === 0) timer = setTimeout(() => gate.reject(new Error('Missing bid request')), 4000);
    if (++arrivals === bidders.length) {
      clearTimeout(timer);
      gate.resolve();
    }
    await gate.promise;
    await route.continue();
  }, { times: 1 })));
}

async function submitBid({ page, user }: Participant, auction: Auction, dollars: number) {
  const response = page.waitForResponse(auction.endpoint + '/bids');
  await page.getByRole('button', { name: 'Place bid' }).click();
  const result = await response;
  const body = await result.json();
  // The form displays its outcome after refreshing the auction.
  await page.locator('.bid-message').waitFor();

  if (result.status() === 409) {
    assert.ok(body.minimumBidCents > dollars * 100, 'Expected a competing bid to raise the minimum');
    return null;
  }

  assert.equal(result.status(), 201);
  const bid: Bid = body;
  assert.equal(bid.bidder.id, user.id);
  assert.equal(bid.amountCents, dollars * 100);
  assert.ok(Date.parse(bid.createdAt) < auction.deadline);
  return bid;
}

async function race(bidders: Participant[], auction: Auction, offers: number[]) {
  await Promise.all(bidders.map(({ page }, i) => page.locator('#bid').fill(String(offers[i]))));
  await synchronizeRequests(bidders, auction.endpoint + '/bids');
  const results = await Promise.all(bidders.map((bidder, i) => submitBid(bidder, auction, offers[i])));
  const accepted = results.filter(bid => bid !== null);
  const highest = Math.max(...offers);
  assert.ok(accepted.some(bid => bid.amountCents === highest * 100), 'Highest offer must succeed');
  if (new Set(offers).size === 1) assert.equal(accepted.length, 1, 'A tie must have one winner');
  console.log('Offers', offers, results.map(bid => bid ? 'accepted' : 'rejected'));
  return { accepted, highest };
}

async function compete(bidders: Participant[], auction: Auction) {
  const rounds: { accepted: Bid[]; highest: number }[] = [];
  let minimum = startingDollars;
  async function playRound(tied: boolean) {
    // Rotate the highest offer so each bidder gets a chance to lead.
    const offers = bidders.map((_, i) => minimum + (tied ? 0 : (i + rounds.length) % bidders.length));
    const round = await race(bidders, auction, offers);
    rounds.push(round);
    minimum = round.highest + 1;
  }

  await playRound(true);
  while (auction.deadline - Date.now() > 5000) {
    await playRound(rounds.length % 3 === 0);
    await delay(350 + Math.random() * 450);
  }
  // Reserve time for one last tie near closing.
  await delay(Math.max(0, auction.deadline - Date.now() - 2200));
  if (auction.deadline - Date.now() > 1000) await playRound(true);
  assert.ok(rounds.length >= 3);
  return rounds;
}

async function verifyClosed({ page }: Participant) {
  await page.getByText('This auction has ended.', { exact: true }).waitFor({ timeout: 10000 });
  assert.ok(await page.getByRole('button', { name: 'Place bid' }).isDisabled());
}

async function verifyLateBid(bidder: Participant, auction: Auction, highest: number) {
  const response = await bidder.page.request.post(auction.endpoint + '/bids', {
    data: { userId: bidder.user.id, amountCents: (highest + 1) * 100 },
  });
  assert.equal(response.status(), 409);
  assert.equal((await response.json()).error, 'This auction has ended');
}

function verifyHistory(detail: AuctionDetail, accepted: Bid[], highest: number) {
  const byId = new Map(accepted.map(bid => [bid.id, bid]));
  assert.equal(byId.size, accepted.length, 'Duplicate accepted bid ID');
  assert.equal(detail.bidCount, accepted.length);
  assert.equal(detail.bidHistory.length, accepted.length);
  assert.equal(detail.currentPriceCents, highest * 100);
  assert.equal(detail.currentBidder, detail.bidHistory[0].bidder.handle);

  let minimum = startingDollars * 100;
  for (const bid of [...detail.bidHistory].reverse()) {
    const original = byId.get(bid.id);
    assert.ok(original, 'Unexpected or duplicate history entry');
    assert.equal(bid.amountCents, original.amountCents);
    assert.equal(bid.bidder.id, original.bidder.id);
    assert.ok(bid.amountCents >= minimum);
    minimum = bid.amountCents + 100;
    byId.delete(bid.id);
  }
}

async function run() {
  const { seller, bidders } = await prepareParticipants();
  const participants = [seller, ...bidders];
  const auction = await publishAuction(seller.page);
  await Promise.all(bidders.map(async ({ page }) => {
    await page.goto(auction.url);
    await page.locator('#bid:enabled').waitFor();
  }));

  await Promise.all(participants.map(showIdentity));
  const rounds = await compete(bidders, auction);
  const accepted = rounds.flatMap(round => round.accepted);
  const highest = rounds.at(-1)!.highest;
  await Promise.all(participants.map(verifyClosed));
  await verifyLateBid(bidders[0], auction, highest);

  const response = await seller.page.request.get(auction.endpoint);
  assert.ok(response.ok());
  const detail: AuctionDetail = await response.json();
  verifyHistory(detail, accepted, highest);
  await Promise.all(participants.map(async participant => {
    const { page } = participant;
    await page.reload();
    await showIdentity(participant);
    await verifyClosed(participant);
    assert.equal(await page.locator('.bid-history-list article').count(), accepted.length);
    assert.equal(await page.locator('.bidder strong').innerText(), '@' + detail.currentBidder);
  }));
  console.log('PASS', {
    rounds: rounds.length,
    accepted: accepted.length,
    rejected: rounds.length * bidders.length - accepted.length,
    highest,
    winner: detail.currentBidder,
  });
}

try {
  await run();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
// Keep the demonstration visible until the operator closes Chrome.
await new Promise<void>(resolve => browser.on('disconnected', () => resolve()));
