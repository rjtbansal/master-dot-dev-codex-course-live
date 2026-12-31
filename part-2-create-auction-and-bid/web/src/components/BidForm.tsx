import { type FormEvent, useState } from 'react';
import { type AuctionDetail, type DemoUser, createBid, formatCurrency, parseDollarsToCents } from '../catalog';

export function BidForm({ item, activeUser, ended, onRefresh }: {
  item: AuctionDetail;
  activeUser: DemoUser | null;
  ended: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const minimum = item.bidCount ? item.currentPriceCents + 100 : item.startingPriceCents;
  const disabledReason = ended ? 'This auction has ended.'
    : !activeUser ? 'Selecting an active bidder…'
    : activeUser.id === item.seller.id ? 'Sellers cannot bid on their own auctions.'
    : minimum > 2_147_483_647 ? 'The highest bid has reached the supported price limit.'
    : refreshFailed ? 'Reload the page to see the latest auction before bidding again.'
    : '';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUser || disabledReason || submitting) return;

    const amountCents = parseDollarsToCents(amount);
    if (amountCents === null || amountCents < minimum) {
      setMessage({ text: `Enter a valid bid of at least ${formatCurrency(minimum)}.`, error: true });
      return;
    }

    setSubmitting(true);
    setMessage(null);
    let outcome: { text: string; error: boolean };
    try {
      const accepted = await createBid(item.slug, activeUser.id, amountCents);
      outcome = { text: `Bid accepted: ${formatCurrency(accepted.amountCents)} by ${accepted.bidder.displayName}.`, error: false };
      setAmount('');
    } catch (error) {
      outcome = { text: error instanceof Error ? error.message : 'Could not place bid.', error: true };
    }

    try {
      await onRefresh();
    } catch {
      setRefreshFailed(true);
      outcome = { ...outcome, text: `${outcome.text} Could not refresh the auction.` };
    } finally {
      setMessage(outcome);
      setSubmitting(false);
    }
  }

  return (
    <form className="bid-form" onSubmit={submit}>
      <label htmlFor="bid">Your bid (USD)</label>
      <div>
        <span aria-hidden="true">$</span>
        <input id="bid" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)}
          placeholder={(minimum / 100).toFixed(2)} disabled={Boolean(disabledReason) || submitting} required aria-describedby="bid-guidance" />
        <button type="submit" disabled={Boolean(disabledReason) || submitting}>{submitting ? 'Placing…' : 'Place bid'}</button>
      </div>
      <p className="bid-guidance" id="bid-guidance">{disabledReason || `Minimum bid: ${formatCurrency(minimum)} · Bidding as ${activeUser?.displayName}`}</p>
      {message && <p className={`bid-message ${message.error ? 'error' : 'success'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </form>
  );
}
