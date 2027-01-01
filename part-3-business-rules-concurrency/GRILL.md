# Part 3 — Bid concurrency and stale offers

## Starting point

Part 3 uses the Part 2 application with its own PostgreSQL database, API and web ports.

- A transaction locks the auction before reading the highest bid. The database checks the deadline again at insertion.
- The first bid can match the starting price. Later bids must exceed the highest bid by at least $1.
- The form validates against the displayed price, refreshes after a submitted bid and retains the amount on rejection.
- The detail page estimates time from the server response and refreshes at closing.
- The four-window simulation exercises simultaneous bids, ties and late submissions.

## Round 1 decisions

- Process offers in auction lock order. Accept an offer that still meets the minimum even if the price changed. Equal offers can succeed only once. With competing $101 and $105 offers against $100, $105 leads either way. $101 enters history only if accepted first.
- Return HTTP 409 with stable conflict codes, a readable explanation and relevant current price, minimum and closing time.
- Preserve a stale amount, explain the new minimum and refresh the price, leader and history. Require deliberate resubmission. If the read fails, show the minimum from the response and disable submission until a manual refresh succeeds.
- Refresh after submission, reload, tab visibility changes and closing. Disable bidding at closing and show the final leader and history. No continuous polling.
- Keep the four-window simulation and add deterministic checks for ties, both lock orders, closing boundaries, lock waits and failed refreshes.

## Round 2 decisions

- Use one injectable application clock for publishing, bid decisions and browser countdowns via `serverNow`. Keep database time for migrations and seed bookkeeping. Part 3 runs one API process. Multiple instances require synchronized clocks and drift monitoring.
- Read the clock once after locking the auction and rereading the highest bid. Accept only before closing and store that exact decision time. A later commit is valid. There is no grace period.
- For an eligible bidder, `AUCTION_CLOSED` takes precedence over `BID_TOO_LOW`. Use `SELF_BID` for sellers. The first bid can equal the starting price. Each increase must be at least $1.
- Confirm acceptance separately from leadership. Show the current leader after refresh if the bidder was immediately outbid.
- If the response is lost, explain that acceptance is unconfirmed, preserve the amount and refresh history for review. Never automatically change or resubmit an offer.
- If the closing refresh fails, keep bidding disabled, show “Last known highest bid” and offer “Retry refresh”.

## Delivered slices

1. Concurrent bidding and recovery. Verify competing offers, conflict feedback, lost responses and refresh retries in the browser.
2. Closing and final results. Verify the application clock, deadline behavior, tab visibility and final result recovery. Repeat the four-window simulation.
