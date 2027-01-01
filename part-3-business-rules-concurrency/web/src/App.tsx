import { useCallback, useEffect, useState } from 'react';
import { watchDeadline } from './auctionDeadline';

import {
  type AuctionDetail,
  type AuctionItem,
  type DemoUser,
  fetchAuction,
  fetchAuctions,
  fetchUsers,
  formatCurrency,
  formatTimeLeft,
} from './catalog';
import { BidForm } from './components/BidForm';
import { BidHistory } from './components/BidHistory';
import { NewAuctionPage } from './components/NewAuctionPage';
import { ProductArt } from './components/ProductArt';
import { ProductCard } from './components/ProductCard';
import { SiteHeader } from './components/SiteHeader';
import { activeUserStorageKey, UserSwitcher } from './components/UserSwitcher';

function Status({ message, error = false }: { message: string; error?: boolean }) {
  return <div className={`page-status${error ? ' error' : ''}`} role={error ? 'alert' : 'status'}><p>{message}</p>{error && <button onClick={() => window.location.reload()}>Try again</button>}</div>;
}

function useAuctionList(query = '', category = '') {
  const [items, setItems] = useState<AuctionItem[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setItems(null);
    setError('');
    let cancelled = false;
    void fetchAuctions(query, category).then((loadedItems) => {
      if (!cancelled) setItems(loadedItems);
    }).catch(() => {
      if (!cancelled) setError('Could not load auctions.');
    });
    return () => { cancelled = true; };
  }, [query, category]);
  return { items, error };
}

function HomePage() {
  const { items, error } = useAuctionList();
  return <><section className="hero container"><div><p className="eyebrow">Compute deserves a second life</p><h1>Serious hardware.<br />Less serious prices.</h1><p>Bid on tested server equipment from data centers and operators across the country.</p><a className="hero-action" href="/search">Browse all auctions <span>→</span></a></div><div className="hero-rack" aria-hidden="true"><span className="rack-light one" /><span className="rack-light two" /><span className="rack-light three" /><div className="rack-unit"><b>GPU–08</b><i /><i /><i /><i /></div><div className="rack-unit"><b>CORE–96</b><i /><i /><i /><i /></div><div className="rack-unit"><b>MEM–1.5T</b><i /><i /><i /><i /></div></div></section><section className="catalog-section container"><div className="section-heading"><div><p className="eyebrow">Ending soon</p><h2>Equipment worth watching</h2></div><a href="/search">View all auctions <span>→</span></a></div>{error ? <Status message={error} error /> : items ? <div className="product-grid">{items.map((item) => <ProductCard key={item.slug} item={item} />)}</div> : <Status message="Loading auctions…" />}</section></>;
}

function SearchPage({ query, category }: { query: string; category: string }) {
  const { items, error } = useAuctionList(query, category);
  const [sort, setSort] = useState('ending');
  const sortedItems = [...(items ?? [])].sort((left, right) => {
    if (sort === 'price') return left.currentPriceCents - right.currentPriceCents;
    if (sort === 'bids') return right.bidCount - left.bidCount;
    return Date.parse(left.endsAt) - Date.parse(right.endsAt);
  });
  return <main className="search-page container"><div className="breadcrumbs"><a href="/">Home</a><span>/</span><span>Search</span></div><div className="search-heading"><div><p className="eyebrow">Catalog</p><h1>{query ? `Results for “${query}”` : (category || 'All auctions')}</h1><p>{items ? `${items.length} ${items.length === 1 ? 'auction' : 'auctions'}` : 'Searching…'}</p></div><select aria-label="Sort auctions" value={sort} onChange={(event) => setSort(event.target.value)}><option value="ending">Ending soonest</option><option value="price">Price: low to high</option><option value="bids">Most bids</option></select></div>{error ? <Status message={error} error /> : !items ? <Status message="Searching auctions…" /> : items.length ? <div className="product-grid search-results">{sortedItems.map((item) => <ProductCard key={item.slug} item={item} />)}</div> : <div className="empty-state"><h2>No equipment found</h2><p>Try a broader term, like “GPU” or “memory.”</p><a href="/search">View all auctions</a></div>}</main>;
}

function ItemPage({ slug, activeUser }: { slug: string; activeUser: DemoUser | null }) {
  const [snapshot, setSnapshot] = useState<{ item: AuctionDetail; receivedAt: number } | null>(null);
  const [clock, setClock] = useState(() => performance.now());
  const [error, setError] = useState('');

  const [refreshFailed, setRefreshFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadAuction = useCallback(async () => {
    const auction = await fetchAuction(slug);
    const next = { item: auction, receivedAt: performance.now() };
    setRefreshFailed(false);
    setSnapshot((previous) => {
      if (previous?.item.slug === slug && previous.item.bidCount > auction.bidCount) return previous;
      if (previous?.item.slug === slug && previous.item.serverNow > auction.serverNow) return previous;
      return next;
    });
    document.title = `${auction.title} · Auction House`;
  }, [slug]);

  useEffect(() => {
    setError('');
    void loadAuction().catch(() => setError('Auction not found or unavailable.'));
  }, [loadAuction]);

  const item = snapshot?.item;
  const serverNow = item ? Date.parse(item.serverNow) : 0;
  const estimatedNow = serverNow + Math.max(0, clock - (snapshot?.receivedAt ?? clock));
  const endsAt = item ? Date.parse(item.endsAt) : Infinity;
  const ended = estimatedNow >= endsAt;
  const needsFinalResult = ended && serverNow < endsAt;

  const refreshResults = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadAuction();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  }, [loadAuction]);

  useEffect(() => {
    if (!snapshot || ended) return;
    const remaining = endsAt - serverNow - (performance.now() - snapshot.receivedAt);
    return watchDeadline(remaining, () => setClock(performance.now()), () => {
      if (performance.now() - snapshot.receivedAt < endsAt - serverNow) {
        void refreshResults();
      }
    });
  }, [snapshot, ended, endsAt, serverNow, refreshResults]);

  useEffect(() => {
    if (needsFinalResult) void refreshResults();
  }, [needsFinalResult, refreshResults]);

  if (error) return <Status message={error} error />;
  if (!item) return <Status message="Loading auction…" />;
  const timeLeft = formatTimeLeft(item.endsAt, estimatedNow);

  return (
    <main className="item-page container">
      <div className="breadcrumbs"><a href="/">Home</a><span>/</span><a href={`/search?category=${encodeURIComponent(item.category)}`}>{item.category}</a><span>/</span><span>{item.title}</span></div>
      <div className="item-layout">
        <div className="item-gallery">
          <ProductArt kind={item.art} label={`Illustration of ${item.title}`} />
          <div className="thumbnail-row"><button className="selected"><ProductArt kind={item.art} label="Main view" /></button><button><span>+</span><small>More photos soon</small></button></div>
        </div>
        <section className="item-summary">
          <p className="product-category">{item.category} · {item.condition}</p>
          <h1>{item.title}</h1>
          <p className="item-kicker">{item.kicker}</p>
          <div className="auction-panel">
            <div className="current-price"><span>{needsFinalResult ? 'Last known highest bid' : item.bidCount ? 'Highest bid' : 'Starting price'}</span><strong>{formatCurrency(item.currentPriceCents)}</strong><small>{item.bidCount} {item.bidCount === 1 ? 'bid' : 'bids'}</small></div>
            <div className="bidder"><span>{needsFinalResult ? 'Last known highest bidder' : 'Highest bidder'}</span><strong>{item.currentBidder ? `@${item.currentBidder}` : 'No bids yet'}</strong></div>
            <div className="ending"><span>Time left</span><strong>{timeLeft}</strong><time dateTime={item.endsAt}>{new Date(item.endsAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></div>
            {refreshFailed && (!ended || needsFinalResult) && (
              <div className="final-refresh" role="alert">
                {ended ? 'Could not load the final result.' : 'Could not refresh the auction.'}
                <button type="button" disabled={refreshing} onClick={refreshResults}>Retry refresh</button>
              </div>
            )}
            <BidForm item={item} activeUser={activeUser} ended={ended} onRefresh={loadAuction} />
          </div>
          <div className="seller-card"><span className="seller-avatar">{item.seller.displayName.charAt(0)}</span><div><small>Sold by</small><strong>{item.seller.displayName}</strong><span>@{item.seller.handle} · {item.location}</span></div></div>
        </section>
      </div>
      <BidHistory bids={item.bidHistory} />
      <div className={`item-details-grid${item.specs.length ? '' : ' details-only'}`}>
        <section><p className="eyebrow">About this item</p><h2>The details</h2><p>{item.description}</p></section>
        {item.specs.length > 0 && <section className="spec-list"><p className="eyebrow">Specifications</p>{item.specs.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</section>}
      </div>
    </main>
  );
}

export function App() {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const query = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const [users, setUsers] = useState<DemoUser[]>([]);
  const [activeUserId, setActiveUserId] = useState<number | null>(null);
  const [userError, setUserError] = useState('');

  useEffect(() => {
    void fetchUsers().then((loadedUsers) => {
      setUsers(loadedUsers);
      const storedId = Number(sessionStorage.getItem(activeUserStorageKey));
      const storedUser = loadedUsers.find((user) => user.id === storedId);
      const selected = storedUser ?? loadedUsers[Math.floor(Math.random() * loadedUsers.length)];
      if (selected) {
        setActiveUserId(selected.id);
        sessionStorage.setItem(activeUserStorageKey, String(selected.id));
      }
    }).catch(() => setUserError('Users unavailable'));
  }, []);

  function switchUser(userId: number) {
    setActiveUserId(userId);
    sessionStorage.setItem(activeUserStorageKey, String(userId));
  }

  const activeUser = users.find((user) => user.id === activeUserId) ?? null;
  useEffect(() => { document.title = 'Auction House'; }, [path]);
  let page = <HomePage />;
  if (path === '/auctions/new') page = <NewAuctionPage activeUser={activeUser} />;
  if (path === '/search') page = <SearchPage query={query} category={category} />;
  if (path.startsWith('/items/')) page = <ItemPage slug={decodeURIComponent(path.slice('/items/'.length))} activeUser={activeUser} />;
  return <div className="app-shell"><SiteHeader initialQuery={query} initialCategory={category} activeUser={activeUser} />{page}<footer><div className="container"><span>Auction House</span><UserSwitcher users={users} activeUserId={activeUserId} error={userError} onChange={switchUser} /></div></footer></div>;
}
