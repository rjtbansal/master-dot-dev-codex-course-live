import { type Bid, formatCurrency } from '../catalog';

export function BidHistory({ bids }: { bids: Bid[] }) {
  return (
    <section className="bid-history-section">
      <div className="bid-history-heading">
        <h2>Bid history</h2>
        <span>{bids.length} accepted {bids.length === 1 ? 'bid' : 'bids'}</span>
      </div>
      {bids.length ? (
        <div className="bid-history-list">
          {bids.map((bid) => (
            <article key={bid.id}>
              <span className="bid-history-avatar">{bid.bidder.displayName.charAt(0)}</span>
              <div><strong>{bid.bidder.displayName}</strong><span>@{bid.bidder.handle}</span></div>
              <div>
                <strong>{formatCurrency(bid.amountCents)}</strong>
                <time dateTime={bid.createdAt}>{new Date(bid.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
              </div>
            </article>
          ))}
        </div>
      ) : <div className="bid-history-empty">No bids yet.</div>}
    </section>
  );
}
