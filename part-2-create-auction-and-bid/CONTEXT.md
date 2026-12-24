# Auction Marketplace

The marketplace for timed auctions of server equipment, where users sell equipment and compete through direct bids.

## Language

**User**:
A predefined marketplace participant who can act as a seller or bidder.

**Active User**:
The user currently acting in a browser session.

**Seller**:
The user who posts and owns an auction.

**Bidder**:
A user who submits a bid on another user's auction.

**Auction**:
A publicly visible offering of equipment with a starting price and closing time. Once published, it cannot be edited or cancelled.
_Avoid_: Product listing when referring to the bidding process

**Starting Price**:
The minimum amount permitted for the first bid on an auction.

**Bid**:
An accepted offer of a specific amount in USD by a bidder. The first bid must meet the starting price, and each subsequent bid must exceed the highest bid by at least $1, even when submitted by the highest bidder.

**Highest Bid**:
The greatest accepted bid on an auction, if any.

**Closing Time**:
The instant at which an auction stops accepting bids.

**Ended Auction**:
An auction whose closing time has passed. It remains visible with its highest bidder, if any.

**Bid History**:
The record of all accepted bids for an auction, including bidder, amount, and submission time.
