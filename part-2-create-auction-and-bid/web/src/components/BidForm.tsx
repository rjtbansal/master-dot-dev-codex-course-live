import { type FormEvent, useState } from 'react';
import { type AuctionDetail, type DemoUser, createBid, formatCurrency, maxAmountCents, parseDollarsToCents } from '../catalog';

function validateAmount(value: string, minimum: number) {
  const input = value.trim();
  if (!input) return { error: 'Enter a bid amount.' };
  if (!/^\d+(?:\.\d{0,2})?$/.test(input)) {
    return { error: 'Enter a positive amount with up to two decimal places.' };
  }
  if (input.endsWith('.')) return { error: 'Enter cents after the decimal point.' };
  const cents = parseDollarsToCents(input);
  if (cents === null) {
    return { error: Number(input) === 0 ? 'Enter an amount greater than zero.' : `Maximum bid is ${formatCurrency(maxAmountCents)}.` };
  }
  if (cents < minimum) return { error: `Bid at least ${formatCurrency(minimum)}.` };
  return { cents };
}

export function BidForm({ item, activeUser, ended, onRefresh }: {
  item: AuctionDetail;
  activeUser: DemoUser | null;
  ended: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [amount, setAmount] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const minimum = item.bidCount ? item.currentPriceCents + 100 : item.startingPriceCents;
  const disabledReason = ended ? 'This auction has ended.'
    : !activeUser ? 'Selecting an active bidder…'
    : activeUser.id === item.seller.id ? 'Sellers cannot bid on their own auctions.'
    : minimum > maxAmountCents ? 'The highest bid has reached the supported price limit.'
    : refreshFailed ? 'Reload the page to see the latest auction before bidding again.'
    : '';
  const validation = validateAmount(amount, minimum);
  const amountError = touched && !disabledReason && !message ? validation.error : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUser || disabledReason || submitting) return;

    if (validation.cents === undefined) {
      setTouched(true);
      setMessage(null);
      return;
    }

    setSubmitting(true);
    setMessage(null);
    let outcome: { text: string; error: boolean };
    try {
      const accepted = await createBid(item.slug, activeUser.id, validation.cents);
      outcome = { text: `Bid accepted: ${formatCurrency(accepted.amountCents)} by ${accepted.bidder.displayName}.`, error: false };
      setAmount('');
      setTouched(false);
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
    <form className="bid-form" onSubmit={submit} noValidate>
      <label htmlFor="bid">Your bid (USD)</label>
      <div>
        <span aria-hidden="true">$</span>
        <input id="bid" inputMode="decimal" value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            setTouched(true);
            setMessage(null);
          }}
          placeholder={(minimum / 100).toFixed(2)} disabled={Boolean(disabledReason) || submitting}
          required aria-invalid={Boolean(amountError)} aria-describedby={amountError ? 'bid-guidance bid-error' : 'bid-guidance'} />
        <button type="submit" disabled={Boolean(disabledReason) || submitting}>{submitting ? 'Placing…' : 'Place bid'}</button>
      </div>
      <p className="bid-guidance" id="bid-guidance">{disabledReason || `Minimum bid: ${formatCurrency(minimum)} · Bidding as ${activeUser?.displayName}`}</p>
      {amountError && <p id="bid-error" className="bid-message error" role="alert">{amountError}</p>}
      {message && <p className={`bid-message ${message.error ? 'error' : 'success'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </form>
  );
}
