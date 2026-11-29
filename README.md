# 5000: the French dice game, for phones

You can play with 1 to 6 people, each on their own phone and from anywhere, or play alone against computer players.
The text is large, the dice are animated, and there's a scoreboard plus a stats page showing how each person plays.

It costs **$0**. It runs on **Vercel** (free Hobby plan) for the website and **Upstash Redis** (free plan) to hold the games, so everyone sees the same table.
You don't need any coding tools. A web browser on a computer is enough.

---

## Put it online (about 15 minutes, one time only)

### 1. Make a free GitHub account
Go to https://github.com/signup. GitHub stores the game's files.

### 2. Upload the files
1. On GitHub, click **+** (top right) and choose **New repository**.
2. Name it `dice-5000`. Leave it **Public** or choose **Private** (both work). Click **Create repository**.
3. On the next page, click the **uploading an existing file** link.
4. Unzip `dice5000.zip` on your computer. Open the `dice5000` folder, select **everything inside it** (`api`, `lib`, `public`, `package.json`, …), and drag it all onto the GitHub page.
5. Click **Commit changes**.

> The top level of the repository should show `api`, `lib`, `public` and `package.json`. If you only see one folder called `dice5000`, you uploaded one level too high. Delete the repository and try again.

### 3. Put it on Vercel
1. Go to https://vercel.com/signup and choose **Continue with GitHub**. Pick the free **Hobby** plan.
2. Click **Add New… → Project**, find `dice-5000`, and click **Import**.
3. Keep all the settings as they are (Framework: *Other*, no build command). Click **Deploy**.
4. In about a minute you get a web address like `https://dice-5000-xyz.vercel.app`. The game works there now, but online play isn't reliable until you finish step 4.

### 4. Add the free database (needed for playing across phones)
1. In your Vercel project, open the **Storage** tab and click **Create Database**. Choose **Upstash for Redis** from the Marketplace.
2. Pick the **Free** plan, choose any region near you, and **connect it to the `dice-5000` project**.
   This adds the settings the game needs (`KV_REST_API_URL`, `KV_REST_API_TOKEN`) on its own.
3. Go to the **Deployments** tab. On the newest deployment, click **⋯ → Redeploy**.
4. Open your web address. The red "Online play isn't fully set up" warning should be gone.

### 5. Share it
Text the web address to the family. On iPhone, open it in Safari, tap **Share → Add to Home Screen**, and it gets its own icon like an app.
On Android, use Chrome's **⋮ → Add to Home screen**.

---

## How to play together
- Everyone opens the site and types their name once. The phone remembers it.
- One person taps **Start a new table**. Everyone else taps **Join** under *Tables waiting for players*, or the host taps **Send the invite link**.
- The host can also **Add a computer player**. **Add a player on this phone** lets two people share one phone.
- The host taps **Start the game**.
- To play alone: choose how many computer players (1 to 5) and tap **Start game**.

## Rules used
These are the rules from https://5000.joris.re/en. Wherever that page was unclear, I made a choice, listed here:
- Singles: 1 = 100, 5 = 50. Three of a kind = face × 100 (three 1s = 1,000). Four of a kind = double, five of a kind = triple. Four 1s = 2,000. **Five 1s in one roll wins instantly.** A straight (1-5 or 2-6) = 500 and counts as using all 5 dice.
- Combinations count only within one roll and can't be split.
- You need 500 in one turn to get on the board, and again if you drop back to 0.
- If all 5 dice score, you roll all 5 again.
- **Take over:** when the previous player stops, you can take their turn points and roll their leftover dice. You must already be on the board.
- **Crosses:** a turn with no score is a ✕. Two ✕ in a row erase your latest score. Stopping with a score clears your crosses.
- **Deadly tie:** stop on a total equal to a score on an opponent's sheet and that score gets crossed out. If it was their current score, they drop back.
- Going over 5,000 is a bust.
- When someone hits exactly 5,000, the round finishes so everyone has had the same number of turns. Matching their 5,000 knocks them back through the deadly tie.
- Optional **Rule of 50** (in *More options*): you can't stop on a total ending in 50.

## Free plan limits
Upstash's free plan includes 500,000 database operations a month. Each phone checks the game about once a second while it's open.
That works out to roughly 80 hours of two-phone play a month, which is far more than family games need. Phones stop checking when the screen is off or the tab isn't showing.

## Files
- `public/` is the website (`index.html`, `style.css`, `app.js`). `engine.js` holds the rules and the computer player. `service.js` handles the lobby, scoreboard and stats.
- `api/[op].js` is the Vercel serverless function. `lib/redis-store.js` talks to Upstash.
- `dev-server.js` lets you test on your own computer: `node dev-server.js`, then open http://localhost:3000. It needs Node 18 or newer and no installs.
