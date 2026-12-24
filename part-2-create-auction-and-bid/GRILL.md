# GRILL.md — Part 2: Create auctions and bid

These product and domain decisions were agreed during the two-round grilling session.

## Foundation

- Build afresh from the Part 1 foundation in the Part 2 directory, retaining Part 2's
  dedicated database and port configuration.
- Use the shared PostgreSQL 16 Docker Compose service with the `auction_part_2` database.

## Actors

- Ten predefined users are seeded in PostgreSQL.
- A new browser tab starts as a randomly selected seeded user. The selection is stored in
  `sessionStorage`, so navigation and reloads within that tab keep the same identity while
  separate tabs can start as different users.
- A user switcher changes the active user for the current browser session.
- There is no authentication. The active user owns auctions they post and cannot bid on
  their own auctions.

## Auctions

- A listing requires title, category, description, condition, location, starting price,
  and a future closing time. The active user supplies seller identity.
- Listings publish immediately and cannot be edited or cancelled. Closing timestamps are
  stored in UTC and displayed in the browser's local timezone. The server determines
  whether the closing time has passed.
- Product artwork is selected from the existing category-based illustrations; there are
  no uploads or external image URLs.
- The six existing catalog items are seeded into PostgreSQL and all catalog, search, and
  detail views read through the API. Seeded auctions have starting prices and no bids.

## Money and bidding

- USD values are stored as integer cents.
- The first bid must be at least the starting price. Each subsequent bid must be at least
  $1 above the highest bid. The highest bidder may increase their own bid.
- Ended auctions remain visible with their ended status and highest bidder, if any.
  Further bids are rejected.
- Every accepted bid is stored and shown with bidder, amount, and timestamp.
- Bid validation and insertion occur in a transaction with an auction row lock so
  simultaneous bids cannot both be accepted at the same amount.
- Auction data refreshes on page navigation, bid submission, and reload.

## Reset behavior

`npm run db:reset` drops only `auction_part_2`, recreates it, applies migrations, and
restores the ten demo users and six original auctions. User-created auctions and bids are
discarded. Normal starts and container restarts preserve data.

## Delivery slices

1. Database-backed marketplace and persistent user switching. Copy the Part 1 foundation,
   seed users and auctions, and browse the catalog, search results, and auction details.
2. Post an auction as the active user. Publish a valid auction through the browser and
   verify it appears in the marketplace after a reload.
3. Place, validate, persist, and inspect bids. Show bid history, highest bidder, and ended
   status, and enforce amount, seller, closing time, and simultaneous bid rules.
