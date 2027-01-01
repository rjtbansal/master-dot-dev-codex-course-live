// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AuctionDetail } from '../catalog';
import { BidForm } from './BidForm';

const bidder = { id: 2, displayName: 'Maya Thompson', handle: 'maya' };
const auction: AuctionDetail = {
  slug: 'gpu', title: 'GPU', category: 'GPUs', art: 'gpu', kicker: '',
  seller: { id: 1, displayName: 'Avery Chen', handle: 'avery' },
  startingPriceCents: 10000, currentPriceCents: 10000, bidCount: 0,
  currentBidder: null, bidHistory: [], endsAt: '', serverNow: '',
  location: '', condition: '', description: '', specs: [],
};

const request = vi.fn();
const refresh = vi.fn();
let root: Root;
let input: HTMLInputElement;
let button: HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', request);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  render(auction);
  input = document.querySelector('input')!;
  button = document.querySelector('button')!;
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function render(item: AuctionDetail) {
  act(() => root.render(<BidForm item={item} activeUser={bidder} ended={false} onRefresh={refresh} />));
}

function typeAmount(value: string) {
  act(() => {
    // Use the native setter so React detects the change on the input event.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it.each([
  ['', 'Enter a bid amount.'],
  ['abc', 'Enter a positive amount with up to two decimal places.'],
  ['-1', 'Enter a positive amount with up to two decimal places.'],
  ['0.00', 'Enter an amount greater than zero.'],
  ['100.001', 'Enter a positive amount with up to two decimal places.'],
  ['100.', 'Enter cents after the decimal point.'],
  ['21474836.48', 'Maximum bid is $21,474,836.47.'],
  ['99.99', 'Bid at least $100.'],
])('blocks "%s" locally and displays the amount error', (value, expected) => {
  expect(document.querySelector('[role="alert"]')).toBeNull();
  typeAmount(value);
  if (value) expect(document.querySelector('[role="alert"]')?.textContent).toBe(expected);
  act(() => button.click());
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(expected);
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(request).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it('clears the error on correction and sends exactly one bid at the starting price', async () => {
  typeAmount('99.99');
  act(() => button.click());
  typeAmount('100.00');
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(input.getAttribute('aria-invalid')).toBe('false');
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ amountCents: 10000, bidder }, { status: 201 }));
  await act(async () => button.click());
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('/api/auctions/gpu/bids', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ userId: 2, amountCents: 10000 }),
  }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('revalidates the typed amount when the highest bid changes', () => {
  typeAmount('101.24');
  render({ ...auction, bidCount: 1, currentPriceCents: 10025 });
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('Bid at least $101.25.');
  act(() => button.click());
  expect(request).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  typeAmount('101.25');
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it('preserves a stale offer and retries only the failed refresh', async () => {
  typeAmount('101');
  request.mockResolvedValueOnce(Response.json({
    code: 'BID_TOO_LOW', minimumBidCents: 10600, error: 'Bid too low',
  }, { status: 409 }));
  refresh.mockRejectedValueOnce(new Error('Offline'));
  await act(async () => button.click());
  expect(input.value).toBe('101');
  expect(button.disabled).toBe(true);
  expect(document.body.textContent).toContain('Bid at least $106');
  const retry = document.querySelector<HTMLButtonElement>('button[type="button"]')!;
  await act(async () => retry.click());
  expect(button.disabled).toBe(false);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledTimes(1);
  expect(input.value).toBe('101');
});

it('preserves the amount and refreshes history after losing the response', async () => {
  typeAmount('101');
  request.mockRejectedValueOnce(new Error('Connection lost'));
  await act(async () => button.click());
  expect(input.value).toBe('101');
  expect(document.body.textContent).toContain('couldn’t confirm');
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(1);
});

it('distinguishes acceptance from leadership after a competing bid', async () => {
  typeAmount('101');
  request.mockResolvedValueOnce(Response.json({ amountCents: 10100, bidder }, { status: 201 }));
  refresh.mockImplementationOnce(() => {
    root.render(<BidForm item={{ ...auction, currentPriceCents: 11000, currentBidder: 'theo', bidCount: 2 }}
      activeUser={bidder} ended={false} onRefresh={refresh} />);
  });
  await act(async () => button.click());
  expect(document.body.textContent).toContain('Your $101 bid was accepted. @theo now leads at $110.');
});
