# earnrate

[![CI](https://github.com/cwasley/earnrate/actions/workflows/ci.yml/badge.svg)](https://github.com/cwasley/earnrate/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/earnrate)](https://www.npmjs.com/package/earnrate)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue)](LICENSE)
[![Data: CC BY-NC 4.0](https://img.shields.io/badge/data-CC%20BY--NC%204.0-lightgrey)](data/LICENSE)

Standing at a register, I never knew which card to use. I wanted a ghost card: one card that always charges the best of my cards. The card networks won't allow one, so I built earnrate instead.

Give earnrate a store, and it tells you which credit card earns the most there, from your own cards or from the 150+ it knows, and why. Save your cards and it tracks your caps and the categories you picked. It values points at earnrate's defaults or at yours, and says what it assumed. People ask it directly, and AI agents can ask it before they pay. It never sees a card number.

- Runs on your machine, in your browser at [earnrate.dev](https://earnrate.dev) (which you can add to your phone's Home Screen and use offline), in the [iPhone app](https://apps.apple.com/app/id6837844691), or in Claude and ChatGPT through the hosted server at `https://mcp.earnrate.dev`, with nothing to install. earnrate.dev, Claude and ChatGPT can share one wallet. No account and no affiliate links; the hosted server counts requests by tool name, nothing about what you ask. See the [privacy page](https://earnrate.dev/privacy).
- U.S. cards and U.S. stores, for now.

> **Status:** early, and it works: the engine, CLI, optional Claude store lookup, MCP server, the hosted server, and the iPhone app (not in this repo). See [the benchmark](docs/benchmark.md) (run 2026-12-05) for how it compares to an existing card-picking MCP server.

## Try it

Needs Node 22 or later (the published package is compiled JavaScript).

```sh
npm install -g earnrate
earnrate restaurants               # the best cards earnrate knows, no setup
earnrate trader joes --cards amex-gold,chase-prime-visa   # just these cards
earnrate whole foods 80            # add an amount to see the dollars back
```

You never have to enter your cards: with none, every answer covers every card earnrate knows. To have earnrate remember yours, track caps and welcome bonuses, and give a cheat sheet for your own wallet, save them:

```sh
earnrate cards sapphire            # find your cards' IDs
earnrate add chase-sapphire-preferred
earnrate add amex-gold
earnrate whole foods
```

Adding a card tells you anything else it needs to earn correctly, such as the categories you picked on Cash+, Amazon Prime for Prime Visa's 5%, or which rotating categories you've activated. `earnrate update` and `earnrate memberships` set those. Memberships and point values (`earnrate values`) can be saved without any cards, and every answer uses them. Using an AI assistant instead? [Add earnrate to it](#use-it-in-an-ai-assistant-mcp) and ask; name your cards or save them there.

With the [example wallet](wallet.example.yaml), it prints:

```
Whole Foods Market

Use Blue Cash Preferred: 6% back. earnrate knows Whole Foods Market, so this is a sure answer.

  1. Blue Cash Preferred  6%
     6% cash back on supermarkets. Superstores, convenience stores, warehouse clubs and meal-kit delivery services are not supermarkets.
  2. Prime Visa           5%
     5% cash back on Whole Foods Market, with your Amazon Prime. Online or in-store in the U.S., but not through Instacart or other third-party sites.
  3. Amex Gold            4%
     4x Amex Membership Rewards on supermarkets, 4% back at 1¢ a point. Superstores, convenience stores, warehouse clubs and meal-kit delivery services are not supermarkets.
  + 6 more cards (--all lists them)

If Amex Membership Rewards points are worth more than 1.5¢ to you, Amex Gold earns more here. This answer counts them at 1¢.
Assumes Whole Foods Market counts as a supermarket; for Blue Cash Preferred and Amex Gold, American Express names it as one.
Points count at 1¢ for SoFi Member Rewards (your saved value), Amex Membership Rewards and Chase Ultimate Rewards.
Category code: usually 5411.
```

Options: `--online` or `--in-store`, `--paying card|apple-pay|google-pay|paypal`, `--valuation flat|points-heavy`, `--cards`, `--member`, `--category`, `--all`, `--json`, `--date`, `--country`. Run `earnrate --help` for details. To keep the wallet somewhere else, set `EARNRATE_WALLET` to its path.

`earnrate cheatsheet` prints the card to use for each everyday kind of purchase this quarter (groceries, dining, gas, Amazon, Costco, flights and travel, hotels, streaming, drugstores, everything else), with your caps, picks and activations as they are now. `--cards` uses cards you name instead, and `--every-card` picks from every card to show what's worth getting. It's also in the My wallet tab on [earnrate.dev](https://earnrate.dev).

`earnrate todo` lists what your saved cards need this quarter, soonest first: bonuses to activate (with Chase's deadline), categories to pick, caps running low, welcome bonuses to finish, spend bonuses you're close to, statement credits to enroll in or use, first-year rates ending, and a renewal check for each fee card in the month before its anniversary. After those, for 60 days, it lists any change an issuer made to one of your cards' terms (the old and new terms, with the issuer's page; a new welcome offer only while you're tracking a bonus from the old one), and one line per card for corrections earnrate made to its own data about it. `--ics earnrate.ics` also writes the dates as a calendar file with reminders. My wallet on earnrate.dev shows the same list as "To do now", with an "Add the dates to your calendar" button.

The renewal check weighs your wallet with the card against your wallet without it, where your other cards pick up its spending: "Amex Gold renews around Nov 20, 2026 ($325 fee). At typical spending, it earns about $32 a year more than your other cards would, plus $184 in credits you use: about $109 a year short of the fee." A card that's well ahead gets one short line. It uses your spending from earnrate.dev's Best setups tab there and typical amounts elsewhere, and needs the card's anniversary (`earnrate update amex-gold --anniversary 11-20`) or its opening date. It gives the math, not a downgrade recommendation: issuers don't publish downgrade paths or retention offers.

`earnrate missed` lists the stores earnrate didn't recognize when you asked here, most asked about first. They're kept only on your computer; [open an issue](https://github.com/cwasley/earnrate/issues) to suggest one for the data.

### Your wallet

The wallet is a YAML file (`~/.earnrate/wallet.yaml`) listing your cards by ID, which is each card's file name in [`data/cards/`](data/cards). `earnrate add`, `update`, `remove`, `memberships` and `values` write it for you and keep your comments, or you can edit it by hand. Only the cards are required:

```yaml
version: 1 # the file's format; earnrate writes it
valuations:
  UR: 1.5 # cents per point; leave out to use earnrate's defaults
memberships: [amazon-prime] # unlocks Prime Visa's 5%
cards:
  - id: chase-sapphire-preferred
  - id: chase-prime-visa
  - id: chase-freedom-flex
    activated: [q4-2026-grocery] # rotating 5% categories you've activated
  - id: usbank-cash-plus
    chosen: # categories you picked for the quarter
      period: 2026-Q4
      picks:
        five-percent: [tv-internet-streaming, movie-theaters]
        two-percent: [gas-ev-charging]
```

Rule IDs for `activated` and the choice slots for `chosen` are in each card's file; membership IDs (such as `bofa-rewards-premier` for a BofA Rewards tier) are in [`data/memberships.yaml`](data/memberships.yaml), and `earnrate memberships` lists them. `earnrate values UR=1.5` saves what a program's points are worth to you; every answer uses it. Add `costco` if you have a Costco membership: Costco Anywhere needs one, and spending answers count its $65 a year unless you have it, hold the card or spend at Costco. Currencies and their default values are in [`data/currencies.yaml`](data/currencies.yaml). Spending caps fill up as you record purchases from an AI assistant or import a statement with `--apply`, and reset with each period.

### Stores earnrate doesn't know

earnrate ships with a curated list of stores. For anything else it falls back to each card's base rate and says so. Pass `--llm` (or set `EARNRATE_LLM=on`) to have Claude guess the category instead:

- It uses your own `ANTHROPIC_API_KEY` and sends only the store name you typed. Amounts, cards and wallet contents never leave your machine.
- Each answer is saved in `~/.earnrate/merchant-cache.json`, so a store is only looked up once.
- The answer is labeled as Claude's guess, shows its reasoning, and is never higher than medium confidence.
- Stores on the curated list never reach Claude.

### Welcome bonuses

When you're working toward a card's sign-up bonus, tell earnrate when the account opened:

```sh
earnrate update chase-sapphire-preferred --bonus-opened 2026-10-01 --bonus-spent 400
```

Or tell your AI assistant ("I opened my Sapphire Preferred on October 1"), or check "I'm working on this card's welcome bonus" in My wallet on earnrate.dev. `--no-bonus` stops tracking it. In the wallet file it looks like this:

```yaml
- id: chase-sapphire-preferred
  bonus: { opened: 2026-10-01, spent: 400 }
```

While the bonus is open and you're behind an even pace to the deadline, that card wins wherever it's accepted, and the answer says how much is left, the weekly pace to finish on time, what the bonus is worth at your point values, and what using it costs compared with your best earner. On pace, it's the pick only where it earns as much as your best card, and it's mentioned where it comes within a point; otherwise your best card wins. Spend counts up as you record purchases from an AI assistant or import a statement with `--apply`; refunds count down. Once it's met or the deadline passes, the card goes back to the normal ranking. With two open bonuses, one behind pace comes first, then the one needing more spend per day.

`spend`, `by` and the reward (`points`, or `dollars` for cash back) default to the card's published offer once earnrate has one; set them when your offer was different. Your own terms stay when you change only the date, and the deadline moves with it.

### First-year rates

Some cards earn more for a stretch after the account opens: Discover it Cash Back's Cashback Match doubles every rate for the first 365 days, and BofA Customized Cash pays 6% in its choice category for the first year. earnrate uses them only for purchases inside that window, so it needs the opening date:

```sh
earnrate update discover-it-cash-back --opened 2026-03-04
```

In the wallet file that's `opened: 2026-03-04` on the card; a tracked welcome bonus's `opened` counts too. Without a date, earnrate never assumes the card is new: it ranks it at its standard rates and says when a first-year rate would change the answer. The to-do list says when a first-year rate ends this quarter.

### Paying abroad

Many cards charge a foreign transaction fee, often 3%, on every purchase outside the U.S., which can wipe out what they earn. Give the country with `--country` (two letters, like `FR`) and earnrate ranks each card after its fee, says what a card with a fee nets, and points out cards that earn extra abroad:

```sh
earnrate restaurants --country GB
earnrate best groceries --country JP   # every card earnrate knows
```

Each card's fee comes from its issuer's rates-and-fees table, and `earnrate cards` shows it. The cheat sheet has an "Abroad" line, on earnrate.dev a "Paying outside the U.S." box does the same, and in Claude or ChatGPT, mention where you're paying.

### Spend bonuses

Some cards pay a bonus once a year after you spend a set amount on them, like the IHG One Rewards cards' "10,000 bonus points after you spend $15,000 on purchases each calendar year". `earnrate cards ihg` lists each card's, with what it pays besides points (status, Elite Night Credits, free nights). Only the points are valued.

Every purchase on the card counts. Once earnrate knows how much you've spent on the card this year, an answer adds the bonus points to the purchase that reaches the total and says so, and `earnrate todo` lists a bonus once you're at least 75% of the way there. Without that tracking, a spend bonus never changes an answer: earnrate doesn't guess at spending it wasn't told about. Spending counts up as you record purchases from an AI assistant or import a statement with `--apply`. You can also set it in the card's settings on earnrate.dev, or in the wallet file:

```yaml
- id: chase-ihg-one-rewards-premier
  milestone_usage:
    spend-15k: { period: '2026', spent: 11200 } # spend-40k counts the same purchases
```

`earnrate simulate` adds a bonus's points to a card's yearly rewards when the year's spending on it reaches the total.

### Statement credits

Some cards give dollars back for spending at a named store, up to a limit each period: Amex Platinum's $75 a quarter at lululemon, Amex Gold's $7 a month at Dunkin', Blue Cash Preferred's $10 a month on Disney+, Hulu or ESPN subscriptions. The purchase still earns the card's rate; the credit comes on top. Asking about the store with no cards saved lists the cards with a credit there first, "With a statement credit", in dollars ("$75 back each quarter, then 1x Amex Membership Rewards"), then the usual ranking by rate. A search for a kind of purchase ("clothing") doesn't.

Uber Cash isn't a statement credit: Uber takes it off at checkout, and any Amex card spends it. With Amex Gold or Platinum saved, an answer at Uber, Uber Eats or Postmates adds up their Uber Cash and says which of your Amex cards earns the most on the rest, counting points only on what that card is charged. DashPass, which many Chase cards include, gets no dollar value, since DoorDash publishes none; at DoorDash, when the pick is another card, the answer says what it earns over your DashPass card, because DashPass applies only when you pay with the card that activated it.

With a saved wallet, a credit that needs enrolling with the issuer counts only once you mark it enrolled, one that doesn't (like Amex Gold's Uber Cash) counts right away, and either only while some is left this period. Given an amount, its dollars count toward that card's return and can make it the pick; without one, the answer shows what's left. Recording a purchase from an AI assistant uses it up, and `earnrate todo` reminds you to enroll and to use what's left before the period ends:

```sh
earnrate update amex-platinum --enrolled lululemon --credit-used lululemon=40
```

In the wallet file that's `enrolled: [lululemon]` and `credit_usage: { lululemon: { period: 2026-Q4, used: 40 } }` on the card. On earnrate.dev it's in the card's settings, where each credit is "Enrolled", "Not yet" or "I don't use this" (or "Using it" for one that needs no enrolling).

A credit you don't use can be marked so: `earnrate update amex-gold --skipped-credits dunkin`, `skipped_credits: [dunkin]` in the file. It then counts nowhere: not toward a pick, not against the fee, and not on the to-do list. For cards named with `--cards`, `--enrolled amex-platinum=lululemon` and `--skipped-credits amex-gold=dunkin` do the same for one answer.

Some credits pay only on a purchase of a certain size (Citi Strata Premier's $100 off a Citi Travel hotel stay of $500 or more), and some end on a date the issuer sets (Sapphire Reserve's Lyft credit, through Sep 30, 2027). Card listings say so; a purchase too small earns no credit, and after the end date the credit counts nowhere. Rules work the same way: Amex Business Platinum's 2x on a purchase of $5,000 or more applies only when the amount is given, and an answer without one says what it would earn.

Annual-fee math counts the credits you use on cards you hold, a full period's worth each period: simulating spending with your own cards says "Amex Gold's credits you use (Dunkin' and Uber) count against its fee: $204 a year." For a card you don't hold, the ranking leaves its credits out, since they're worth it only if you'd spend at those places anyway, and shows what it would net if you used them all beside it: in `simulate`, `offers`, the annual-fee math on each card's page and the site's Best setups tab. The cheat sheet picks by rate alone and leaves credits out.

"Is the annual fee worth it?" has the same answer in `earnrate cards` and the card search in Claude or ChatGPT as on the card's page: what covers the card's fee (its credits, its points, what it earns beyond a no-fee 2% card on typical spending, and a checked bag at the airline's own price), the result ("$136 ahead", "$134 short" or about even), for a points card that comes up short the point value that would cover the fee, and up to three perks it names but doesn't count. A search that finds 3 cards or fewer gives it with each card's rates; search for the card by name.

### Free nights

Some hotel cards give a free night each year after the account anniversary, with no spending needed: IHG One Rewards Premier's Anniversary Free Night (up to 50,000 points), Marriott Bonvoy Boundless's Free Night Award (up to 35,000 points), and the same on IHG Premier Select and Business and Marriott Bonvoy Brilliant and Business. earnrate values one at its point cap times your value for the hotel's points, always "up to": at IHG's default 0.5¢, the Premier's night is up to $250 a year. `earnrate cards ihg` lists each card's, with the id to mark it by.

Like a credit that needs no enrolling, a free night counts against the card's fee only once you say you use it: `earnrate update chase-ihg-one-rewards-premier --enrolled anniversary-night` (`enrolled: [anniversary-night]` in the file), or "Using it" in the card's settings on earnrate.dev. Until then the to-do list asks, in the card's "Do you use ...?" line, and a renewal check that comes up short says what the night would add. `--skipped-credits anniversary-night` (or "I don't use this") leaves it out everywhere. With it counted, the renewal check names the night when it's what puts the card ahead.

If a night is worth something else to you (you'd only use it at a cheaper hotel, or the hotels you'd pick cost more in cash), say so: `earnrate update chase-ihg-one-rewards-premier --night-value anniversary-night=300` (`night_values: { anniversary-night: 300 }` in the file, "Worth to you" under the night in the card's settings on earnrate.dev, or tell Claude or ChatGPT). It then counts at that, as yours rather than "up to", and is marked used; `--night-value anniversary-night=none` goes back to the cap. Hilton Honors Aspire's Annual Free Night Reward has no point cap ("one standard accommodation"), so it's listed but counts only once you give it a value this way.

For a card you don't hold, a free night is shown apart like credits, never ranked on: in `simulate`, the annual-fee math on each card's page and, from the second year, `offers`. Free nights earned by spending (Hilton's and Marriott's after $15,000 or more a year) are spend bonuses, shown but not valued.

### Which new card?

These compare every card earnrate knows that's open to new applicants:

```sh
earnrate best groceries                               # every card, ranked for one purchase
earnrate simulate groceries=600 dining=300 other=1000 # best cards and pairs for a year
earnrate simulate groceries=600 other=1000 --wallet   # what a new card would add to yours
```

`best` ranks every card earnrate knows for a store or a category, each set up at its best (the right category pick, activated, cap unused), with its annual fee and what earning the rate takes. Rates that need a membership like Amazon Prime are listed separately unless you've saved it (`earnrate memberships amazon-prime`) or pass `--member amazon-prime`, and a card you can only get with a membership (Verizon Visa, Costco Anywhere) is named after the ranking, not in it, unless you've given that membership, hold the card, or are buying at the store that implies it (Costco, for Costco's). `simulate` spends your monthly amounts for a year, applying caps as they fill and reset, and ranks single cards and two-card pairs by rewards minus annual fees, naming cards that need a membership apart the same way (spending at Costco counts as Costco's). Both take `--no-fee`, `--cash` or `--points`, `--issuer`, `--business` and `--valuation`. Welcome bonuses are left out of both; for those:

```sh
earnrate offers --monthly 1500
earnrate cards amex gold --monthly 1500 --would-use dining # is one card worth it?
```

Answers "which card next?" in two groups, Worth keeping and Just for the bonus, each ranked on its first two years: what a card adds to your cards (it takes the purchases where it earns more than they do), plus its welcome bonus at your point values, less its fees and any paid membership it needs that you don't have. When nothing is worth keeping, it says so. `--monthly` is about what goes on your cards a month, counted as one of five ranges and split like a typical household's; without it, typical spending. A bonus counts only if the low end of the range reaches its minimum spend. With no cards saved, cards are compared with a no-fee 2% card, or with having none (`--no-card-yet`). Statement credits and free nights aren't counted; `earnrate cards` counts the ones you name with `--would-use`. A card that needs a membership you haven't given is named after the groups. Rates are each card's standard ones.

If you can't or won't get cards from an issuer (Chase, over its 5/24 rule), `earnrate skip-issuers chase` saves that, and next-card answers here, in "would another card help?" and in Claude or ChatGPT leave its cards out; `--skip-issuer chase` does it for one answer, and `--none` clears the list. earnrate never assumes an issuer's application rules, since they aren't published as terms it can quote.

A card the issuer likely won't open for you, because of a card you have (saved, or named with `--cards`) or had, is listed last as likely not eligible. One whose bonus it rules out keeps its place if it's worth keeping without it, and is listed as likely no bonus if not. `--points`, `--no-fee` and `--business` narrow it down. Each offer is the public one on the issuer's page, checked twice a week (the earning rules weekly), with the issuer's eligibility rules in its note and the highest public offer earnrate has recorded for the card since it started tracking it. Offers can differ by person and by how you apply, and it covers only the cards earnrate knows. There are no affiliate or apply links.

### Import a statement

See what your purchases would have earned on earnrate's picks, using your cards' activity downloads:

```sh
earnrate import activity.csv --card amex-gold
earnrate import gold.csv:amex-gold sapphire.csv:chase-sapphire-preferred
```

It totals what each card earned against the best card in your wallet for each purchase, lists the stores where another card would have earned the most, and flags stores your issuer codes differently than earnrate assumes. Name several statements, each with its card, to get one report across them. It reads Amex and Chase activity CSVs. Download the CSV rather than a PDF statement: Chase's PDFs print the full card number in the payment coupon, and earnrate never handles card numbers.

- It's a dry run unless you pass `--apply`, which records cap usage for the current period and spending toward an open welcome bonus in your wallet. Refunds lower both.
- Only the date, description, amount, category and (for Chase) transaction type columns are read. The statements themselves are never stored: `--apply` writes cap, welcome-bonus and spend-bonus totals to your wallet, and a hash of each recorded purchase to `imported.json` beside it, so importing the same file twice never counts twice.
- For a store earnrate doesn't know, it uses the statement's category and marks the row, since another issuer may code it differently.
- `--valuation points-heavy` values Amex and Chase points at transfer rates instead of your wallet's values, which can change which card wins.

On earnrate.dev, the [statement check](https://earnrate.dev/statement) runs the same comparison in your browser, against the wallet saved there or cards you tap for that check. The page is a single file whose security policy forbids every request once it has loaded, so the file never leaves your device, and it saves nothing. Recording totals from a statement (`--apply`) stays on the command line.

## Supported cards

150+ cards, each modeled from the issuer's own terms and checked weekly against them:

- **American Express:** Gold, Platinum, Blue Cash Preferred, Blue Cash Everyday, Business Gold, Business Platinum, Blue Business Plus, Blue Business Cash, and Classic Green for people who still have it
- **American Express airline and hotel:** Delta SkyMiles Blue, Gold, Platinum, Reserve, Gold Business, Platinum Business, Reserve Business; Hilton Honors, Surpass, Aspire, Business; Marriott Bonvoy Brilliant, Bevy, Business
- **Chase:** Sapphire Preferred, Sapphire Reserve, Freedom Unlimited, Freedom Flex, Freedom Rise, Ink Business Cash, Ink Business Unlimited, Ink Business Preferred, Ink Business Premier, Prime Visa, Disney Visa, Disney Premier Visa, Disney Inspire Visa
- **Chase airline and hotel:** United Gateway, Explorer, Quest, Club, Business, Club Business; Southwest Plus, Premier, Priority, Premier Business, Performance Business; Aeroplan; British Airways, Aer Lingus, Iberia; IHG One Rewards, Premier, Premier Select, Business; World of Hyatt, World of Hyatt Business; Marriott Bonvoy Boundless, Bold, Bountiful
- **Citi:** Strata Elite, Strata Premier, Strata, Double Cash, Custom Cash, My Best Buy Visa, Costco Anywhere Visa (personal and business); AAdvantage MileUp, Platinum Select, Globe, Executive, Business
- **Capital One:** Venture X, Venture, VentureOne, Savor, SavorOne, Quicksilver, QuicksilverOne, Quicksilver Secured, Platinum, Platinum Secured, Venture X Business, Spark Cash Plus, Spark Cash, Kohl's Card, Kohl's Rewards Visa, REI Co-op Mastercard
- **Wells Fargo:** Active Cash, Autograph, Autograph Journey
- **Bank of America:** Customized Cash Rewards, Unlimited Cash Rewards, Travel Rewards, Premium Rewards; Atmos Rewards Ascent, Summit, Business
- **Cruise lines:** Royal ONE Visa Signature and Norwegian Cruise Line World Mastercard (Bank of America); Carnival Rewards Mastercard and Princess Rewards Visa (Barclays)
- **TD Bank:** Target Circle Card, Nordstrom card, Nordstrom Visa
- **U.S. Bank:** Cash+, Altitude Go, Altitude Connect, Smartly Visa Signature, Amazon Business World Elite Mastercard, Prime Business World Elite Mastercard
- **PNC:** Cash Rewards Visa
- **Bilt:** Blue, Obsidian, Palladium
- **USAA** (for members): Eagle Adapt, Eagle Ascend, Eagle Ascend Secured, Cashback Rewards Plus, Preferred Cash Rewards, Eagle Navigator
- **Credit One Bank:** Platinum X5, Omni Rewards, Premier, Wander, Platinum Rewards, Platinum Rewards with No Annual Fee, Platinum Visa for Rebuilding Credit, American Express for Rebuilding Credit, Secured Card
- **Credit unions:** Navy Federal cashRewards, cashRewards Plus, More Rewards American Express; PenFed Power Cash Rewards; Caltech EFCU Platinum Mastercard; Alliant Cashback Visa Signature
- **Others:** Apple Card (Goldman Sachs), Discover it Cash Back, Discover it Miles, Discover it Chrome, SoFi Unlimited 2%, JetBlue Plus, Wyndham Rewards Earner, Gap Encore Credit Card and Gap Encore Mastercard (Barclays), Robinhood Gold Card, PayPal Cashback Mastercard, Sam's Club Mastercard, Venmo Credit Card, Verizon Visa Card, Amazon Store Card, MyLowe's Rewards Credit Card, TJX Rewards Credit Card, TJX Rewards Platinum Mastercard and OnePay CashRewards Mastercard (Synchrony), Fidelity Rewards Visa Signature (Elan), Bread Cashback American Express (Bread Financial)

Store cards (Target, Kohl's, Nordstrom, Amazon, Lowe's, TJX, Gap) only come up at their own stores. Airline, hotel and cruise line cards count only what the card itself earns, not the points a program gives members however they pay, and their perks (bags, lounges) aren't counted; a yearly free night counts only as described under [Free nights](#free-nights).

Something the format can't express yet (Bilt's rent earning, Citi Nights) is listed as a `todo:` in that card's file rather than guessed.

Spotted a wrong rate, or want a card added? [Open an issue](https://github.com/cwasley/earnrate/issues) with a link to the issuer's own page.

## Use it in an AI assistant (MCP)

**In Claude, nothing to install:** open [earnrate in Claude's connector directory](https://claude.ai/plugins/id/plugin_01An64uH9xA8BPKRvpcM135K) and connect it, or find it in Claude on the web or the desktop app under Customize → Connectors. It then works in Claude on your phone and in Cowork too. When you connect it, an earnrate page opens once, where you start an anonymous wallet: no email, just a recovery code you keep. Then ask anything: with no cards saved it answers from every card. Name your cards for answers about yours, and save them to track caps and welcome bonuses across your Claude apps. From the chat you can export the wallet for the command line, switch to another one, or delete it. To use the same wallet on earnrate.dev, choose "Use the same wallet as Claude or ChatGPT" in My wallet there.

**In Claude Code:** signed in with the same Claude account, Claude Code has the connector too, with the same wallet; run `/mcp` to check. If Claude Code uses an API key instead, add it with the command below, then run `/mcp` to sign in (the earnrate page starts a new wallet, or opens yours with its recovery code):

```sh
claude mcp add --transport http earnrate https://mcp.earnrate.dev
```

**In ChatGPT, nothing to install:** open [earnrate in ChatGPT's plugin directory](https://chatgpt.com/plugins/plugin_asdk_app_6aea9b7f6a508191840c485b05f5672b) and connect it, or find it under Plugins in ChatGPT's sidebar. It's the same server as the Claude connector, with the same tools and the same earnrate sign-in page. To use the wallet you already have in Claude, choose "In Claude or ChatGPT" on that page and type its recovery code.

Use the connector or the local extension, not both: each keeps its own wallet, and with both connected Claude may answer from either. Each one says which wallet it used.

**Or run it on your computer:** `earnrate mcp` runs earnrate as a local MCP server over stdio, with 15 tools (the connector has the same ones, plus `export_wallet`, `import_wallet`, `delete_wallet` and `switch_wallet` for its saved wallets):

- `best_card_for_purchase`: which card to use, with reasons
- `best_cards_for` and `simulate_spending`: compare every card earnrate knows, for one purchase or a year of spending, with no wallet needed
- `resolve_merchant`: how a store was identified
- `list_wallet`: a to-do list for your cards right now, then your cards, caps left this period, chosen categories, statement credits left, welcome-bonus and spend-bonus progress and the point values you've set
- `cheat_sheet`: the card to use for each everyday kind of purchase this quarter
- `compare_welcome_offers`: which card to get next, as worth keeping or just for the bonus, with each card's public sign-up offer
- `record_purchase`: books a purchase against its cap, any open welcome bonus, the card's yearly spend bonuses and an enrolled statement credit in your wallet file, keeping your comments
- `search_cards`, `add_card`, `update_card`, `remove_card`, `set_memberships` and `set_point_values`: set up the wallet in conversation, including what your points are worth (memberships and point values need no cards)
- `set_card_history`: cards you used to have, so `compare_welcome_offers` can check each issuer's published repeat-bonus rule ("Not before March 2027")

Both servers also offer four prompts, ready-made questions you can pick in Claude instead of typing one. None needs your cards:

- `which-card`: which credit card to use at a store or for a kind of purchase, with an optional amount, country and way of paying
- `cheat-sheet`: the card for each everyday kind of purchase
- `this-quarter`: what to do with your saved cards now (activations, picks, caps, welcome bonuses)
- `set-up`: save your cards by name, with their picks and memberships

Saving cards is optional: name them in the conversation for one answer, or ask the assistant to save them, and it finds them, adds them, and asks about anything a card needs, like this quarter's Cash+ picks.

For a store earnrate doesn't know, the calling model can pass a `category` (e.g. `grocery.supermarket`). It's used only for unknown stores and is labeled in the answer. The command line takes the same thing as `--category`.

**Claude Desktop, running locally:** download [earnrate.mcpb](https://github.com/cwasley/earnrate/releases/latest/download/earnrate.mcpb) and open it; Claude Desktop installs it (Settings → Extensions). No terminal or Node install needed. Its one setting is where your wallet file lives, by default `~/.earnrate/wallet.yaml`, the same file the command line uses.

To run it locally in Claude Code:

```sh
claude mcp add --scope user earnrate -- npx -y earnrate mcp
```

Other MCP clients take the same command in their config:

```json
{
  "mcpServers": {
    "earnrate": { "command": "npx", "args": ["-y", "earnrate", "mcp"] }
  }
}
```

It reads the same wallet as the command line (`~/.earnrate/wallet.yaml`, or `EARNRATE_WALLET` set in the server's `env`).

## How it works

```
store name
  → resolve    category, channel, and the assumption behind them
  → evaluate   every rule on every card: network, dates, caps, picks, activations
  → value      your cents per point, with pooling
  → rank       winner, runner-ups, flip points, warnings, confidence
```

- **Card terms are data, not code.** Each card is a YAML file of rules (category, rate, cap, channel, dates, activation, required membership), validated with Zod. Every rule carries a short quote from the issuer's own page, and a test fails if one is missing. The engine has no card-specific branches.
- **Stores resolve to a category plus the assumption behind it.** "Assumes Whole Foods Market counts as a supermarket" is stated in the answer, and venues that can code more than one way (a restaurant inside a stadium or hotel) come back at medium confidence with the alternative spelled out. Unknown stores fall back to base rates, or to an opt-in, cached and labeled Claude guess.
- **The engine is pure and deterministic.** Given a purchase, a date and a set of cards (yours, or every card), it checks every rule against network acceptance, the date window, caps already used (split when a purchase straddles one), quarterly picks and activations, then values points at your cents-per-point, including pooling (Freedom Unlimited points are worth Sapphire points when you hold both). Ties, the valuation at which the runner-up would win, stale data, and a rotating card whose new quarter isn't in the data yet all show up in the answer.
- **Wallet edits keep your file intact.** Adding or changing a card, or recording a purchase, splices in only the lines that changed and checks the result before saving, so comments and formatting in your YAML survive.
- **Issuer pages are watched.** A weekly GitHub Action opens each issuer page in a headless browser, checks every quote is still there, and opens an issue when terms move. It stores only hashes of issuer text. An hourly check confirms earnrate.dev and the hosted server are up, and a daily one checks them end to end (a browser load of the site, sign in, ask, save a card, delete the wallet, and the server's error counts), opening an issue if anything fails.
- **It's tested end to end.** Golden cases written from issuer terms, CLI snapshot tests, an MCP round trip over real stdio, an install test that packs and installs the npm package, and a check that no committed file contains a card number. CI runs all of it on every push.

The code is TypeScript run directly by Node 24 (`src/`), with the engine in `src/engine/`, store matching in `src/merchants/`, and the CLI and MCP server as thin layers over them. `site/` is earnrate.dev, which runs the same engine in the browser, and `remote/` is the hosted server at mcp.earnrate.dev.

## Keeping card data current

Every rule in `data/cards/` carries a short quote from the issuer's own page. In a clone of this repo, `yarn check-sources` opens each issuer page in a headless browser and reports:

- rules whose quote is no longer on the page, which usually means the rule changed
- earning lines that appeared or disappeared since the last baseline, such as a new perk

A GitHub Action runs it every Monday and opens a "Card source changes" issue when something moved or a page couldn't be read. After updating a card file, run `yarn check-sources --update --cards <ids>` to record the new baseline for those cards' pages. Some issuers block headless browsers on shared servers; those pages are listed as "couldn't check", and running the command locally covers them. The first run needs `yarn playwright install chromium`.

Rotating categories (Freedom Flex) are added each quarter once the issuer posts them. Until then, answers say that quarter's categories are missing rather than guessing.

## Privacy Policy

earnrate needs no account. The local version has no telemetry; the hosted server counts requests and errors by tool or page, with the kind of app they came from, and how many wallets are started and used each day and each week, never what was asked. The full policy is at [earnrate.dev/privacy](https://earnrate.dev/privacy); in short:

- **Claude and ChatGPT:** earnrate's server at mcp.earnrate.dev receives each question the app asks it (a store or kind of purchase, and any amount, country, spending or cards you gave) and answers without keeping it; request logging is off. It counts requests and errors by tool or page, with the kind of app they came from, and how many wallets are started and used each day and each week. Connecting it starts an anonymous wallet (a recovery code, no email). It holds only what you save: card IDs and the details you gave, memberships and point values, never card numbers, and is encrypted with its own key that only your recovery code or your connected apps can unlock. Delete it any time; it's deleted automatically after 13 months unused, or a week if it's never used.
- **What it stores locally:** your wallet, a YAML file on your computer (`~/.earnrate/wallet.yaml` unless you set `EARNRATE_WALLET`). It lists cards by product ID, like `amex-gold`, plus your category picks, activations and how much you've spent toward caps. earnrate never asks for or stores card numbers, expiry dates, security codes or bank logins. When you ask about a store earnrate doesn't recognize, its name goes in `~/.earnrate/missed-merchants.json` (`earnrate missed` lists them; `EARNRATE_MISSED_MERCHANTS=off` keeps no list).
- **What the local version sends:** nothing, by default. The optional store lookup (off unless you turn it on with your own Anthropic API key) sends only the name of a store earnrate doesn't recognize to Anthropic's API, and saves the answer in `~/.earnrate/merchant-cache.json`.
- **AI assistants:** when you use earnrate through Claude, ChatGPT or another assistant, that assistant's provider sees the conversation, including earnrate's answers, under its own privacy policy.
- **earnrate.dev:** everything you enter on the site stays in your browser, except when you add the cheat sheet to Apple Wallet: then pass.earnrate.dev receives what the pass needs (card IDs, picks, activations, checkout names, memberships and the date) and keeps none of it. A short link you make to a wallet report stores what that report shows. If you turn on syncing with Claude or ChatGPT, the wallet (cards and any checkout names, cards you used to have, picks, activations, anniversary and opening dates, welcome bonus progress and terms, cap and spending totals, credits and free nights used and not used, how much of each credit you've used, what a free night is worth to you if you've said, memberships, point values, issuers left out of next-card answers) goes to mcp.earnrate.dev and is stored encrypted, like the connector's. Searches, stores and amounts you ask about still never leave the browser. The sign-in stays in a cookie the page's scripts can't read. The site counts which of its parts get used, by name only, and counts visits with Cloudflare Web Analytics, without cookies.
- **iPhone app:** every answer is worked out on the phone, and your wallet, searches and settings stay there, with no account and no analytics. It downloads card data from earnrate.dev in requests that carry nothing about you, and sends pass.earnrate.dev what the Apple Wallet pass needs only when you tap Add to Apple Wallet.
- **Retention:** locally, your data lives only in files you control, for as long as you keep them. Delete the wallet file, or clear the site's data in your browser, to remove it. A saved wallet on mcp.earnrate.dev lasts until you delete it or leave it unused for 13 months (a week, if it's never used); the record that an app is connected goes after 90 days unused.
- **Terms:** [earnrate.dev/terms](https://earnrate.dev/terms).
- **Contact:** [hello@earnrate.dev](mailto:hello@earnrate.dev).

## Working on earnrate

Development needs Node 24 or later: the repo runs its TypeScript directly, with no build step. The published package is compiled and runs on Node 22 or later.

```sh
git clone https://github.com/cwasley/earnrate.git && cd earnrate
yarn install
yarn earnrate whole foods 80   # runs src/ directly, no build
yarn validate                  # typecheck, lint, format check and tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Licensing

- **Code** (everything outside `data/`) is [MIT](LICENSE).
- **Data** (card rules, stores, categories and currencies under `data/`) is [CC BY-NC 4.0](data/LICENSE). It's free for personal and non-commercial use, with attribution.
- **The earnrate name and icon** aren't covered by the MIT license: forks are welcome under their own name.
- **Commercial use of the data needs a license.** That includes serving it through your own API or MCP server, or using it in a paid product. Contact licensing@earnrate.dev.

Not legal advice; this is a good-faith structure.

earnrate's answers are information about card terms, not financial, credit or other professional advice. Issuers change their terms, and every answer names the rule it used, so check the card's issuer page (linked in its file) before a big purchase.
