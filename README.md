# Plinko

Play-money Plinko with hold-to-drop (Space or the button), auto mode, cash-outs and a full cash-out history. Each player sets their own buy-in at sign-up: the cost of a good evening out, in $ or ₹. All game text uses ASD-STE100 Simplified Technical English.
Live at https://plinko.akshaydongare.com

## What's here

| Path | What it does |
|---|---|
| `index.html` | The game. On the live site a new visitor plays 10 balls as a guest. Then the player signs up, and the game is saved to the account. |
| `og.png` | The picture that chat apps show with a link to the game. The `og:` tags in `index.html` point to it on the live site. |
| `icon-maskable-512.png` | The home screen icon for Android. Android cuts this icon to a circle or to a different shape, so the board is smaller and stays in the middle. `manifest.webmanifest` points to it. |
| `admin.html` | Players dashboard and the pot at `/admin`, only for the emails in `ADMIN_EMAILS`. |
| `api/auth.js` | Sign-in: 6-digit email codes, passkeys, sign out, delete account. |
| `api/state.js` | Loads and saves each player's game (balance, settings, cash-out history). Each save also feeds the pot when the pot is on. |
| `api/pot.js` | The shared pot and its last wins, for all visitors. |
| `api/admin.js` | Every player's email, dates and history for the dashboard. The switch of the pot. |
| `lib/` | Redis over REST, cookies and sessions, email sending, the rules of the pot (`lib/pot.js`). |
| `dev/serve.mjs` | Local dev server with an in-memory database (`dev/db.mjs`) and fake email. |
| `dev/pot.test.mjs` | Tests for the pot. They need no secrets and no network. |

No build step: Vercel serves the HTML files as they are and runs `api/` as functions.

## Run it locally

```
npm ci
node dev/serve.mjs
```

This serves the full app at http://localhost:3000 with an in-memory database and fake email, so it needs no secrets. Sign-in codes print in the terminal. Any email works, and `akshay@akshaydongare.com` is the admin. Data is lost when the server stops.

To run the tests of the pot:

```
node --test dev/pot.test.mjs
```

## Environment variables (set in Vercel)

| Name | What it is |
|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis REST endpoint and token (any `*_REST_API_URL` / `*_REST_API_TOKEN` pair also works). All keys are stored under `plinko:`, so the database can be shared with other projects. |
| `RESEND_API_KEY` | Resend key for sending sign-in codes from `codes@plinko.akshaydongare.com`. The codes go from the subdomain so that codes that bounce do not hurt the mail of the main domain. Limit the key to `plinko.akshaydongare.com`. |
| `ADMIN_EMAILS` | Comma-separated emails that can open `/admin`. |

## Start-up picture on iPhone

- An iPhone shows a start-up picture from the push on the Home Screen icon until the page is ready. Without one, the screen is white.
- The picture is the game screen with nothing in it: the red background, the cabinet, the board, the cards and the drop bar.
- There are no picture files. `startPic` in `index.html` draws the picture in Safari for the screen of that phone, and iOS takes it when the player adds the app to the Home Screen.
- A copy of the app that is already on a Home Screen has no picture. Remove that copy and add the app again to get one.
- Safari cannot tell the height of the status bar of the installed app, so `startPic` has a small table of iPhone screen heights. A screen that is not in the table gets a usual value, and the shapes can be some points off.
- Android makes its own start-up screen from `manifest.webmanifest`.

## Double tap on iPhone

- An iPhone app on the Home Screen zooms the page on a double tap of a disabled button. Safari does not. `touch-action:manipulation` does not stop the zoom on a disabled button.
- It occurs when a player pushes the drop button fast and the button goes off between two pushes: the balance is less than the bet, or the guest balls are used.
- On a touch screen, a disabled control lets a touch through to the box behind it (`pointer-events:none`), and that box does not zoom. The rule is in a `pointer:coarse` block, so a mouse shows the same cursor as before.
- A test browser does not have this zoom. Check a change to this rule on the iPhone simulator, in an app that you add to the Home Screen.

## To clear the game data of all players

- `DATA_V` in `lib/state.js` is the data version. Each save holds the version that wrote it.
- If you raise `DATA_V`, the server replaces each older save with an empty game when it next reads that save. Balance, sessions and history go. The account and the two sound settings stay.
- This cannot be undone. Version 2 started on 25 November 2026 and version 3 on 26 November 2026.

## The fall of a ball

- The path of a ball is fixed at the moment of the drop: one 50/50 choice for each row. The fall is only a picture of that path. It does not change the odds.
- The ball makes one bounce on each peg of its path. It lands a little to the left or to the right of the top of the peg and leaves the peg to that side.
- Each hop to the next peg is a true flight. The side speed does not change in the air, and gravity makes the curve. Each hop has its own height and its own time (`HOP` and `makeBall` in `index.html`).
- Nothing turns the ball in the air and no bounce goes against the peg. A first version used ball physics with a search and a push toward the slot. It let a ball bounce on one peg for more than a second and turned some bounces around, so it looked fixed. It was removed.
- Each ball has the color of the risk it was dropped with: blue for Low, gold for Medium, magenta for High (`BALL` in `index.html`). The chute at the top shows the color of the next ball. The color is only a look. The path and the payout do not depend on it.
- The colors came from player feedback that asked for light, medium and heavy balls. Weights that move balls to the edges or to the middle were not added. With these payout tables, a light ball that bounces outward on 55 of 100 bounces pays back 108% to 183%. Risk already gives the same choice, and every board pays back about 99%.
- A tilt of the board and ball controls in the header lights were not added either. A tilt that works changes the payback, and a tilt that does not work is a fake control. Phones do not show the header lights.

## Sound and music

- All sound is made in the browser with Web Audio. There are no sound files.
- The win sounds are a mallet on a G major pentatonic scale, so that hits at the same time stay in tune.
- The music is one loop of 8 bars in G major ("Casino floor"): bells that go up and down on a soft pad, with a slow pulse. It is in `index.html`, below the win sounds.
- The header has two round buttons. The note button is for the music. The speaker button is for the game sounds. Each button has its word below it: "Music" and "Sounds". Each button has its own on and off, and the game saves the two settings with the account.
- A browser lets sound start only after a touch, a click or a key. So the music starts with the first one after the game shows, at any place on the page. This is also true after a reload. A browser that lets sound start with no touch plays the music at once.
- If the music is on but silent (after a reload, or after iOS stops the sound), a push on the note button starts it. That push does not turn the music off.
- In Chrome, a reload with F5, Cmd+R or Ctrl+R keeps the music with no touch. The page does that reload itself, and Chrome then lets the sound start. The reload button of the browser and a phone cannot do this: there the first touch starts the music.
- The music stops when the note button is off, when the page is hidden and on the sign-in card.
- The music is quiet. Its average level is 6 dB below the ball sounds, and its peaks are 15 dB below. The value is `bus.gain` in `musStart`.
- A save from before the music has no music setting. If that player had the sound off, the music is off too.

## Buy-in and currency

- Sign-up asks one question: "How much does a good evening out cost you?" The answer is the player's buy-in. There are 4 tiles and a field for a different amount.
- The currency comes from the device's time zone: India gets ₹, all other places get $. A small link on the question changes it. Amounts are never converted.
- Tiles: $50, $100, $200, $300 and ₹1,000, ₹2,000, ₹3,000, ₹5,000. Limits: $10 to $5,000 and ₹200 to ₹2,00,000. They are in `CURS` in `index.html` and `STAKE` in `lib/state.js`.
- Bets scale with the buy-in: the default bet is 1% and the minimum is 0.1%.
- A player can change the buy-in between sessions. The currency is locked after the first session, because amounts in two currencies cannot be added. The dashboard shows totals for all players in evenings out.

## How sign-in works

- A new visitor plays at once: 10 balls as a guest, with no account. The drop button shows how many are left on a second line ("9 before sign-up"). After the 10th ball the sign-up card comes and cannot close.
- No text says "free". The game never asks for money, and "free" makes a player expect a paid part later.
- A visitor is a device that never signed in. A device that signed in before gets the sign-in card at once.
- The count stays on the device in `localStorage` (`plinko-guest`). A person who clears the browser data, or uses a private window, gets 10 new balls. This is accepted.
- The guest game goes into the new account. The currency stays the one of the guest game. It does not go into an account that uses another currency.
- Visitors do not show on the admin page.
- New players sign in with their email and a 6-digit code (expires in 10 minutes, 5 tries, 5 codes an hour).
- A phone can load the page again when the player comes back from the mail app. The open code request (email, name, buy-in) stays on the device for 10 minutes in `localStorage` (`plinko-code`), so the card for the code comes back. A sign-in or "Use a different email" removes it.
- After that they can add a passkey (Face ID, Touch ID, Windows Hello or a phone via QR) for one-tap sign-in.
- Sessions last 30 days in an HttpOnly cookie. Signing out clears the game from that device.
- Guest history on a device is merged into the account the first time that device signs in.

## The pot (it is off)

- The game gets a shared pot. One cent of each dollar bet goes to the pot. Each ball can win the whole pot, and the chance is in proportion to the bet. All players see a win. Then the pot starts again.
- Why: chips that cost nothing have no stake. A score that counts what a player has left gives the first place to the player who did not play. With the pot, the cent that a casino keeps goes back to one of the players.
- A simulation of 6 players for 4,000 weeks on the default board: the board took $1.06 from each $100 bet, and the pots gave back $1.00. Each player ended about even. A player who did not play won nothing.
- There is one pot for the whole game, not one for each table. A small pot does not grow. A table of friends is a view of the same pot.
- The pot keeps the cents of all earlier players until one ball wins it. Players do not have to play at the same time. After a win the pot starts from a floor, not from zero.
- The game does not convert amounts, so the pot counts in evenings out. Each player sees the pot in the player's own money.
- Not added, with the reason:
  - One buy-in a day. A lock is a stake only for a player who already wants to play.
  - A round of 10 balls with a meter for the true chance. The meter stops the pull of the game, and the round needs too much thought.
  - A public list of the debt of each player. All names go red, and the player who played least is at the top.
  - Fake players. A small player count stays hidden, and the pot and the last winner show.
- The pot shows on the board, in the top left corner, across from the last hits. It uses no extra room. The plate is smaller on the smallest phones. Not picked: a sign above the board (the page gets 56 px longer), a tab on the drop button (it covers the settings), a line in the drop button (the guest count is there).
- The pot rides on the save. At each save, the server works out the bets of the account since its last save, adds one cent of each dollar to the pot and draws the win. The answer to the save carries the pot. A read-only route gives the pot to a guest and to a player who does not play. A guest sees the pot but cannot win it.
- Chips cost nothing, so a player can push Re-buy all day and bet the maximum. A faked save gives the same result. A cap stops both: the server counts only so much betting for one account in one second and in one day. The site owner can bar an account from the pot.
- Not picked now: the server deals the balls in racks of 25. It stops a faked save at one call for each rack, but the server must then own the balance. It is the way to go if chips become scarce.
- The server counts up to 2.5 evenings out of bets for one account in one day (UTC), and up to 1 evening out in one second. With a buy-in of $100, the first $250 of bets each day count: 250 balls with the default bet, about 2 minutes of auto.
- Why: a player who plays each day then counts 17.5 evenings out in a week, less than two times the least. So that player alone does not make the pace slower, and the other players keep the same chance. In a simulation of 3,000 weeks with the code of the server, 3 friends with 2 visits in a week in all win a pot about each 23 days, and about each 25 days when one more player plays 20 minutes of auto each day. A faked save or an auto clicker counts the same as that player.
- The cost: bets above the limit do not count, about 4 of each 10 evenings out of bets in the simulations. So a quiet game has fewer pots than with a high limit: the 3 friends alone win a pot about each 23 days, not 15.
- Not picked: 5 evenings out (17 days for the friends alone, 31 with the daily player), 10 (15 and 57 days) and 20 (15 and 98 days: the daily player takes almost all pots).
- The limit of 1 evening out each second only stops a burst. Fast auto with the default bet is 0.06 evenings out each second.
- A pot is won about two times each week. The server sets the odds from the counted bets of the last 7 days: when players bet more, one win needs more bets. So the rhythm stays the same when the number of players changes.
- Not picked: about one win each day (a busy game gets 7 small wins in a week), about one win each week (half as many wins), and fixed odds of one win for each 200 evenings out of bets (a quiet game can wait months for a win).
- One win needs 10 evenings out of bets or more, as an average. So a very quiet game has fewer wins than two in a week. This least has an effect only when the bets of a week are less than two times the least.
- Why: when almost no one plays (2 visits in a week), a pot is won about each 15 days, and one win comes for each 4.2 visits (with the first day limit of 20 evenings out; the day limit of 2.5 makes it about each 23 days). So the plate does not stay the same for long, and a win is still special. These numbers come from a simulation of 300 weeks with the code of the server, with about 2.5 evenings out of bets in a visit.
- Not picked: 5 evenings out (a pot about each 8 days, but almost one visit in two wins, and the house pays back $19 of each $100 bet: two times as much), 20 (a pot about each 30 days) and 40 (a pot about each 68 days: the plate stays the same for two months, and that tells a visitor that no one plays). At 60 visits in a week, all four values give the same 2.1 wins in a week.
- After a win the pot starts again at one evening out. The house pays this floor.
- Why: the most probable case is that almost no one plays. With a floor of one evening out, the pot is worth a look when one player is alone. With no house money, the pot of a quiet game is some cents.
- The cost: in a quiet game the players get back more than they bet (about $6.50 of each $100 bet with the day limit of 2.5 evenings out, and the board takes $1.06). Chips cost nothing, so this is accepted.
- Not picked: a quarter of an evening, a tenth of an evening, and no house money (one fifth of each pot stays for the next win).
- A choice for the pot must work when almost no one plays. Do not pick an option because it is good with many players.
- The winner gets a ticket, like the cash-out ticket: "You won the pot", the amount and one button, Collect. Auto stops. The win goes to the balance when the player pushes Collect, and coins fly from the ticket to the balance. A win that waits shows as a ticket at the next visit, also on another device.
- Why: when almost no one plays, a light player wins a pot about each 23 days, so a win must not go by unseen. A look that plays by itself is gone after some seconds. The ticket waits, also for a player who comes back later. A win comes with a save, up to 4 seconds after the balls, so it does not belong to one ball. The ticket does not have to match a ball.
- Not picked: the plate grows to the middle of the board and turns gold for 3 seconds, confetti and a band across the board for 4 seconds, and a gold flash of the plate for 3 seconds. All three go away while the player looks at something else.
- When another player wins the pot, a band goes across the board for 4 seconds: "A player won the pot" and the amount, in the money of the player who sees it. Only a player who has the page open at that moment sees it. The winner sees the ticket, not the band.
- The band shows no name. Many players type joke names, and the game must not look like spam. When no text that a player typed goes to other players, no filter is necessary, and the name card stays true: only the owner of this site can see the name. With few players, a name points to one person.
- The cost: when almost no one plays, almost no one is on the page at the moment of a win, so few players see the band. A visitor who comes later sees the pot go down and does not learn why.
- Not picked: the last win under the plate with the name (the name card must change, and a long name is cut on small phones), the last win under the plate with no name (it stays until the next win, so a later visitor learns why the pot went down), the plate counts down from the old pot at the next visit, and nothing new.
- When a player pushes the plate, the card of the pot grows out of it into a square, as the Total net tile grows into the history. It keeps the dark colors of the plate. The card tells how the pot works in four lines, and shows the last wins as tiles: the amount of each win in the money of the player, newest first, up to 10. Before the first win it says "No win yet." A guest also reads "Sign up to win the pot."
- Why: the tiles show that players win the pot. They have no date, no count and no name, so the card works when almost no one plays. A date such as "52 days ago" tells a visitor that few people play.
- Not picked: how it works and nothing more (nothing shows that people win), the last wins with the date (in a quiet game a pot is won about each 23 days), the pot and its parts with a Tiles / Pie toggle (in a quiet game the part from bets stays small, and that tells a visitor that few people play), and no card (the plate does nothing when a player pushes it).
- On a phone less than 381 px wide, the text of the card is smaller and its lines are closer. With 10 wins, a guest on a phone 375 or 360 px wide sees all of the lines and the first row of tiles. On a wider screen, nothing changes.
- Why: in a quiet game there are few wins, so one row of tiles is enough. The line for a guest, "Sign up to win the pot.", stays in view on all phones.
- The cost: on a phone 320 px wide, only the top of the first row of tiles shows. To see the wins, the player must scroll the body of the card.
- Not picked: the card with no change (on a phone 375 px wide, the tiles are below the edge), the smaller text with the wins in one row that scrolls to the side (on a phone 390 px wide, the line for a guest goes under a fade, and on a computer the row is hard to scroll with a mouse wheel), and the wins first (on all phones the line for a guest goes under the fade, and in a quiet game a visitor first reads "No win yet.").
- The site owner turns the pot on and off on the admin page, in a tile for the pot. It is next to the Players tile and has the colors of the plate: the pot in evenings out, and On or Off. A push grows it into a square, as the Players tile does. The square has the switch, the part of the pot from the house and from bets, the last wins with the date, and the barred players. The card of a player has a button that bars the player from the pot or removes the bar.
- Why: in a quiet game, the owner must see that the pot works: when the last win was, and how much of the pot the house paid. The game hides the dates of the wins on purpose, so the admin page is the one place to see them.
- The cost: more to build than one line, and on a phone the body of the square scrolls.
- Not picked: a line under the totals with one button (the owner does not see the wins, the pace or the part from the house), a switch at the top next to "Back to the game" (the same, and no amount), a panel for the pot under the totals that is always open (a view must grow in place), and no control (the owner keeps the POST, and a phone has no easy way to send it).

### The server part of the pot

- The pot is off until the site owner turns it on. With the pot off, a save has the same answer and the same record as before.
- The server keeps a record with each save: the bets that it counted, and the time. The browser cannot write this record. The new bets of a save count up to a limit for each second since the last save, and up to a limit for each day.
- The limit for the day is a counter in the database, not a value in the record. Many saves at the same instant all read the same record, but the database adds to the counter in one step, so the saves cannot pass the limit. The key of the counter has the email, so an account that is deleted and made again has the same counter.
- A win takes the pot from the database in one step, and the floor goes in its place. Two wins at the same instant cannot take the same pot.
- A win waits on the server until the browser of the winner says that it added the amount to the balance. The browser says this in the same save that holds the new balance, so a win is not added two times and is not lost.
- The server keeps no name with a win. The list of wins that all players get has the amount and the time of each win. The server keeps the account of each win in the list, but it sends that only to the same account, as `own`. A deleted account leaves no trace in the list.
- `GET /api/pot` gives the pot, the last 10 wins, and the floor and the day limit for the card of the pot (`floor`, `day`) to all visitors. The CDN keeps this answer for 5 seconds. `GET /api/pot?me=1` also gives the wins that wait for the account (`mine`) and the ids of the wins of the account in the list (`own`), and needs a sign-in.
- The site owner turns the pot on and off, bars an email and removes a bar, with a POST to `/api/admin`: `{"pot":"on"}`, `{"pot":"off"}`, `{"bar":"an email","on":true}`, `{"bar":"an email","on":false}`. A body with no `on` bars the email. A new bar needs an account with the email, so a wrong email bars no one ("No account has this email."). A bar comes off any email, also when its account is deleted. The admin page sends them: the switch from the square of the pot, the bar from the card of a player, and the removal from the card or from the square.
- The pace is the counted bets that one win needs, as an average. The server adds the counted bets of all accounts to a count for each day (UTC). The pace is the bets of 3.5 days at the rate of the last 7 days. The server keeps the pace for 10 minutes, then works it out again.
- A player who bets much makes the pace slower with those bets. So the game still has about two wins in a week, and that player gets a share of them, not more wins.
- A simulation of 3,000 weeks with the code of the server and the day limit: 20 evenings out of bets in a week give 1.2 wins in a week, 150 give 2.0, and 1,000 give 2.0 with an average win of 3.9 evenings out. 5 evenings out in a week give one win in about 3 weeks. About 4 of each 10 evenings out of bets are above the day limit and do not count. A new pot has no play before it, so the first week of a busy game has 5 or 6 wins.
- The amounts are in `POT` in `lib/pot.js`. All amounts are decided: one cent of each dollar, 3.5 days between wins, the floor of 1 evening out, the least pace of 10 evenings out, and for one account 1 evening out for each second and 2.5 for each day. A test checks that one player at the day limit each day does not change the pace.
- The tests use the in-memory database of the dev server, which has the same commands as Redis. They do not show that the code works with the real database. On 3 December 2026 the site owner turned the pot on at the live site. A check after the switch showed that the switch put the floor in the pot and that saves added their bets to it, with no error in the server log. A win on the real database is not checked yet.

### The plate of the pot

- The board shows the plate only while the pot is on. With the pot off, the page looks the same as before.
- The plate shows the pot in the money of the player, in whole units: the evenings out times the buy-in of the open session, or times the buy-in of the account before a buy-in. A guest sees the plate too.
- A long amount gets a smaller font, so that the plate keeps its width. The free space between the plate and the pegs is 12 px or more on the phones that the tests use (a phone 360 wide has the least). Do not make the plate wider or taller without that check.
- The page reads `GET /api/pot` at the start and when the page comes back into view. While the pot is on, it reads the pot again each 30 seconds, and each save answer also brings the pot. A pot that is off is read again only at the next start or return to the page.
- The plate has no player count: a small count tells a visitor that the game is empty. It has the dark edge of the other ink buttons, because pushing it opens the card of the pot.

### The card of the pot

- The card grows out of the plate into a square, with the steps of the history: `sqRect` gives the square, and the card starts at the size and place of the plate. On a phone the plate is at the top of the board, so the card grows down from it. Close, Escape and a push outside the card close it. The card goes back into the plate, and the plate gets the focus.
- The four lines have the floor and the day limit from `GET /api/pot`, in the money of the player. A save answer has no list of wins and no floor, so the page keeps the ones from the last read of the pot.
- A tile is a win of the list, newest first: the evenings out times the buy-in, in whole units, as on the plate. Each tile is 64 px square. A long amount gets a smaller font.
- While the card is open, the page reads the pot as before, and the card shows the new pot and the new wins. When the pot goes off, the card closes at once.
- Space does not drop a ball while the card is open. A win ticket and the sign-up card of a guest wait until the card closes.
- When the player asks for less motion, the card opens and closes with no movement.
- On a phone, the square card is short, and its body scrolls. On a phone less than 381 px wide, the text is 13 px, the lines are 4 px apart, and the pot is 30 px. With 10 wins, a guest on a phone 390, 375 or 360 px wide sees all of the lines and the first row of 4 tiles. The next rows are below the edge.
- Known issue: on a phone 320 px wide, only the heading "Last wins" and the top of the first row of 3 tiles show. To see the wins, the player must scroll the body of the card.

### The win ticket

- The page learns of a win from the answer to a save. A win that waits comes from `GET /api/pot?me=1`, which the page reads after a sign-in and when the page comes back into view.
- The ticket shows when no other card is open: after the sign-in cards, the cash-out ticket and the history. Each win has its own ticket.
- The amount is the pot times the buy-in of the open session, rounded to the cent (to the rupee in INR). With no open session it is the pot times the buy-in of the account, and the win waits in the balance for the next buy-in.
- Collect has the focus, and Space does not drop a ball while the ticket is open. The ticket has no close button and does not close with Escape: Collect is the one step.
- The saved game keeps the ids of the last 20 wins that went to the balance (`potIds`). A win with an id in this list does not go to the balance again, also when the server did not get the message.
- A save tells the server the ids in `potIds` that this page did not send before (`potAck`), in the same save that holds the balance with those wins. So a save that the server does not take tells the server nothing.
- When another device saved first, the server refuses the save. The page takes the game of the other device and reads the wins that wait again, so the ticket shows again if the win still waits. Two devices that show the same win add it one time.
- When the player asks for less motion, the coins do not fly.
- A win of the pot is not part of what the board paid back. The open session keeps its pot wins in `potIn`, and the cash-out record keeps them in `pot`. The percent in the history and the two percents on the admin page leave them out. The net and the result of a session include them, because the wins are money of the player.
- The history and the admin page use one function, `pct`, for each paid-back percent. It rounds to millionths of a percent first, so the noise of a division cannot move a tie. Then it rounds the tie up: a true 66.25% shows as 66.3% in the history, in the facts of the player and in the sum line of the admin page. The sum line counts each bet in evenings out of its session, so it is the same as the percent of a player only when all sessions have the same buy-in.

### The band of a win

- The page shows the band when a read of the pot finds a newer win, the read before was less than 45 seconds earlier, and the page is in view. So the first read after the page opens shows no band, and a win from before a visit shows no band. The page reads the pot each 30 seconds, and the CDN keeps the answer for 5 seconds, so the band comes up to 35 seconds after the win.
- A win of this account shows no band. A page with a sign-in reads `own` from `GET /api/pot?me=1` before it shows the band. That read also brings the wins that wait, so another device of the winner shows the ticket. If the read fails, the page shows no band, because the win can be of this account.
- The amount is the win in evenings out times the buy-in of the open session, or of the account before a buy-in, in whole units, as on the plate. A long amount gets a smaller font.
- The band is over the plate and the last hits, and under the bottom bar of a phone. It comes in with a short movement and goes with a fade. When the player asks for less motion, it does not move.
- A screen reader reads "A player won the pot" and the amount from a status line.

### The pot on the admin page

- The tile of the pot is next to the Players tile. It shows the pot in evenings out, with two decimals at most, and a green label, On, while the pot is on. With the pot off, the tile shows Off and "Push to turn it on."
- A push on the tile grows it into the square of the pot, with the steps of the Players square. Close, Escape and a push outside the square close it. The square goes back into the tile, and the tile gets the focus.
- The square has a switch, On and Off. A push on the side that is not set does not change the pot. The button shows "Push again to turn on" or "Push again to turn off" for 4 seconds, and a second push in that time sends the change. The game uses the same step for "Delete my account". When the square shows again, the wait stops.
- The page has `touch-action:manipulation`, as the game has, so two fast pushes on the switch do not zoom the page in Safari on an iPhone. A pinch still zooms. A test browser does not have this zoom: check a change to this rule on the iPhone simulator.
- The page shows a change at once. If the server does not make the change, the page goes back to how it was, and a red line under the switch tells why: "The pot did not change." and the reason, for example "There is no connection. Check your internet connection. Then do the step again." The line goes away when the square shows again. While the server works on a change, the page does not send another change.
- With the pot on, the line under the heading shows the pot and the pace: "On. It has 1.23 evenings out. A win needs about 10 evenings out of bets." The body shows the part of the pot from the house and the part from bets, each with its percent. After a win, the house puts the floor in the pot. So the part from the house is the floor, or all of the pot when it is less than the floor, and the rest is from bets. Then come the last wins, newest first, each with its date and its amount in evenings out. The game does not show the dates of the wins, so the admin page is the one place to see them.
- On a screen 768 px wide or less, the tiles are above the totals. Next to two tiles, the totals would be less than 280 px wide, and a long amount would go out of the panel. On a phone, the two tiles are side by side, 340 px wide or less in all. On a phone less than 375 px wide, the tiles have less padding, smaller numbers and 12 px text. An amount with more than 4 characters gets a smaller font. The numbers of the two tiles are level. On a computer, the Players tile looks the same as before.
- If the answer of the server has no pot, the page shows no tile for the pot.
- The card of a player has a button next to "All players": "Bar from the pot", or "Remove the bar" for a barred player. The facts of the player have a line for the pot: "Can win" or "Barred". The change shows at once. If the server does not make it, the card goes back and a red line tells why, as for the switch.
- The square of the pot lists the barred players, each with "Remove the bar". With no barred player, it says "No player is barred. To bar a player, open the card of the player."
- On a phone 320 px wide, the two buttons of a card are on two lines.
- When an account is deleted, the bar stays on its email, so a new account with that email is barred too. The square lists the email with no name, and "Remove the bar" removes the bar.

Play money only. Nothing here takes or pays out real money.
