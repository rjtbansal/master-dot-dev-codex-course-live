import { type FormEvent, useState } from 'react';
import { categories, createAuction, type DemoUser, parseDollarsToCents } from '../catalog';

const conditions = [
  'Used · Fully tested',
  'Open box · Bench tested',
  'Certified refurbished',
  'New old stock',
  'Used · Minor wear',
];

function localDateTimeValue(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function NewAuctionPage({ activeUser }: { activeUser: DemoUser | null }) {
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [defaultEnd] = useState(() => localDateTimeValue(new Date(Date.now() + 86_400_000)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUser || submitting) return;

    const data = new FormData(event.currentTarget);
    const startingPriceCents = parseDollarsToCents(String(data.get('startingPrice')));
    if (startingPriceCents === null) {
      setError('Enter a positive starting price in USD with at most two decimal places (maximum $21,474,836.47).');
      return;
    }
    const endsAt = new Date(String(data.get('endsAt')));
    if (Number.isNaN(endsAt.getTime()) || endsAt.getTime() <= Date.now()) {
      setError('Choose a closing time in the future.');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const created = await createAuction({
        userId: activeUser.id,
        title: String(data.get('title')),
        category: String(data.get('category')),
        description: String(data.get('description')),
        condition: String(data.get('condition')),
        location: String(data.get('location')),
        startingPriceCents,
        endsAt: endsAt.toISOString(),
      });
      window.location.assign(`/items/${created.slug}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not post this auction.');
      setSubmitting(false);
    }
  }

  return (
    <main className="new-auction-page container">
      <div className="breadcrumbs"><a href="/">Home</a><span>/</span><span>Sell equipment</span></div>
      <div className="new-auction-heading">
        <h1>Post an auction</h1>
        <p>Your auction goes live as soon as you post it.</p>
      </div>
      <form className="auction-create-form" onSubmit={submit}>
        <fieldset disabled={submitting}>
          <legend>Equipment</legend>
          <div className="form-grid">
            <label className="wide">Title<input name="title" required minLength={3} maxLength={120} placeholder="NVIDIA A100 PCIe 80GB" /></label>
            <label>Category<select name="category" required defaultValue="GPUs">{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
            <label>Condition<select name="condition" required defaultValue={conditions[0]}>{conditions.map((condition) => <option key={condition}>{condition}</option>)}</select></label>
            <label className="wide">Description<textarea name="description" required minLength={10} maxLength={4000} rows={6} placeholder="What was it used for, how was it tested, and what is included?" /></label>
          </div>
        </fieldset>
        <fieldset disabled={submitting}>
          <legend>Auction details</legend>
          <div className="form-grid">
            <label>Starting price (USD)<span className="money-input"><span aria-hidden="true">$</span><input name="startingPrice" required inputMode="decimal" placeholder="1250.00" /></span></label>
            <label>Closing time (local)<input name="endsAt" type="datetime-local" step="1" required defaultValue={defaultEnd} /></label>
            <label className="wide">Item location<input name="location" required minLength={2} maxLength={100} placeholder="Chicago, IL" /></label>
          </div>
        </fieldset>
        <div className="form-submit">
          <div className="seller-identity">
            <span className="seller-avatar">{activeUser?.displayName.charAt(0) ?? '…'}</span>
            <div><small>Posting as</small><strong>{activeUser?.displayName ?? 'Choosing a seller…'}</strong>{activeUser && <span>@{activeUser.handle}</span>}</div>
          </div>
          <div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" disabled={submitting || !activeUser}>{submitting ? 'Posting…' : 'Post auction'}</button>
          </div>
        </div>
      </form>
    </main>
  );
}
