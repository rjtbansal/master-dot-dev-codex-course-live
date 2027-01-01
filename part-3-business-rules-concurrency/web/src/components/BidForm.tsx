import { type FormEvent, useState } from 'react';
import { type BidOutcome, type AuctionDetail, type DemoUser, createBid, formatCurrency, maxAmountCents, parseDollarsToCents } from '../catalog';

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

function describeOutcome(outcome: BidOutcome, item: AuctionDetail, minimum: number, refreshFailed: boolean) {
  if (outcome.kind === 'unconfirmed') return 'We couldn’t confirm your bid. Review the bid history before bidding again.';
  if (outcome.kind === 'rejected') return outcome.error;
  if (outcome.kind === 'conflict') {
    if (outcome.code === 'BID_TOO_LOW') return `Another bid was accepted. Bid at least ${formatCurrency(minimum)}.`;
    return outcome.error;
  }
  const { bid } = outcome;
  const accepted = `Your ${formatCurrency(bid.amountCents)} bid was accepted.`;
  if (refreshFailed) return accepted;
  if (!item.currentBidder || item.currentPriceCents < bid.amountCents) return accepted;
  if (item.currentBidder === bid.bidder.handle) return `${accepted} You’re the highest bidder.`;
  return `${accepted} @${item.currentBidder} now leads at ${formatCurrency(item.currentPriceCents)}.`;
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
  const [outcome, setOutcome] = useState<BidOutcome | null>(null);
  const [closed, setClosed] = useState(false);
  const displayedMinimum = item.bidCount ? item.currentPriceCents + 100 : item.startingPriceCents;
  const minimum = outcome?.kind === 'conflict' ? Math.max(displayedMinimum, outcome.minimumBidCents) : displayedMinimum;
  const disabledReason = ended || closed ? 'This auction has ended.'
    : !activeUser ? 'Selecting an active bidder…'
    : activeUser.id === item.seller.id ? 'Sellers cannot bid on their own auctions.'
    : minimum > maxAmountCents ? 'The highest bid has reached the supported price limit.'
    : refreshFailed ? `Could not refresh the auction. Minimum bid: ${formatCurrency(minimum)}.`
    : '';
  const validation = validateAmount(amount, minimum);
  const amountError = touched && !disabledReason && !outcome ? validation.error : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUser || disabledReason || submitting) return;

    if (validation.cents === undefined) {
      setTouched(true);
      setOutcome(null);
      return;
    }

    setSubmitting(true);
    setOutcome(null);
    const result = await createBid(item.slug, activeUser.id, validation.cents);
    if (result.kind === 'accepted') {
      setAmount('');
      setTouched(false);
    }
    if (result.kind === 'conflict' && result.code === 'AUCTION_CLOSED') setClosed(true);
    await refresh();
    setOutcome(result);
  }

  async function refresh() {
    setSubmitting(true);
    try {
      await onRefresh();
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
    } finally {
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
            setOutcome(null);
          }}
          placeholder={(minimum / 100).toFixed(2)} disabled={Boolean(disabledReason) || submitting}
          required aria-invalid={Boolean(amountError)} aria-describedby={amountError ? 'bid-guidance bid-error' : 'bid-guidance'} />
        <button type="submit" disabled={Boolean(disabledReason) || submitting}>{submitting ? 'Placing…' : 'Place bid'}</button>
      </div>
      <p className="bid-guidance" id="bid-guidance">{disabledReason || `Minimum bid: ${formatCurrency(minimum)} · Bidding as ${activeUser?.displayName}`}</p>
      {amountError && <p id="bid-error" className="bid-message error" role="alert">{amountError}</p>}
      {refreshFailed && !ended && (
        <button type="button" disabled={submitting} onClick={refresh}>Retry refresh</button>
      )}
      {outcome && !(ended && outcome.kind === 'conflict' && outcome.code === 'AUCTION_CLOSED') && (
        <p className={`bid-message ${outcome.kind === 'accepted' ? 'success' : 'error'}`}
          role={outcome.kind === 'accepted' ? 'status' : 'alert'}>
          {describeOutcome(outcome, item, minimum, refreshFailed)}
        </p>
      )}
    </form>
  );
}
