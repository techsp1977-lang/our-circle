# Our Circle — setup guide

Your family app: household chats, a shared photo and video album (kept at original quality), birthdays and big days with nudges, weekly check-in reminders, and a private voice journal you can print as a book.

It runs on its own, outside Claude. It uses two free services:
- **GitHub Pages** hosts the app (the web address your family opens).
- **Firebase** (by Google) handles logins, messages, photos and journals.

Plan on about 45 minutes the first time. Do the parts in order.

---

## Part 1 — Put the app online and try the demo (10 min)

1. Unzip `our-circle.zip`. All the app files sit together in one folder (no subfolders), so uploading from a phone or any browser works.
2. Go to **github.com** and sign in.
3. Click **+** (top right) → **New repository**.
   - Repository name: `our-circle`
   - Choose **Public** (free GitHub Pages needs a public repository; your family's data is never stored here, only the app's code).
   - Click **Create repository**.
4. On the new repository page, click **uploading an existing file**.
5. Open the unzipped folder, select **all the files inside it**, and drag them into the browser window (or tap **choose your files** and select them all). Wait until every file is listed, then click **Commit changes**.
6. Click **Settings** (top of the repository) → **Pages** (left side).
   - Under **Branch**, choose `main` and `/ (root)`, then click **Save**.
7. Wait about a minute and refresh. The page shows your address, like `https://YOUR-GITHUB-NAME.github.io/our-circle/`.
8. Open that address. You'll see the app in **demo mode** with sample Proctor family data. Use the **View as** menu at the top to see it as Jamison, Leah and others. Demo data stays only in that browser.

---

## Part 2 — Create the Firebase project (15 min)

1. Go to **console.firebase.google.com** and sign in with your Google account.
2. Click **Create a project** (or **Add project**).
   - Name: `our-circle`
   - Turn **off** Google Analytics (not needed).
   - Click **Create project**, then **Continue**.

### Logins
3. Left menu → **Build** → **Authentication** → **Get started**.
4. On **Sign-in method**, click **Email/Password**, turn on the first switch, **Save**.
5. Click **Add new provider** → **Google** → turn on → pick your email as the support email → **Save**.
6. Still in Authentication, open the **Settings** tab → **Authorized domains** → **Add domain** → type `YOUR-GITHUB-NAME.github.io` → **Add**.

### Database (messages, dates, journals)
7. Left menu → **Build** → **Firestore Database** → **Create database**.
   - Location: `nam5 (United States)` → **Next**
   - Choose **Start in production mode** → **Create**.
8. Open the **Rules** tab. Delete everything in the box. Open the file `firestore.rules` from your unzipped folder in a text editor (TextEdit or Notepad), copy all of it, paste it into the box, then click **Publish**.

### Photo and video storage
9. Firebase needs the pay-as-you-go **Blaze** plan before it turns on file storage. Click **Upgrade** (bottom of the left menu) → **Blaze** and add a card.
   - Set a **budget alert** of $5 when it asks. A family your size should stay at or near $0 for the first year; you'll get an email if that ever changes.
10. Left menu → **Build** → **Storage** → **Get started** → **production mode** → choose the same US location → **Done**.
11. Open Storage's **Rules** tab. Replace everything with the contents of `storage.rules`, then **Publish**. If Firebase asks to let Storage rules read Firestore, click **Grant** (this is how it checks that someone is in your family before showing a photo).

### Connect the app to Firebase
12. Click the gear (top left) → **Project settings**. Scroll to **Your apps** → click the **</>** (web) button.
    - Nickname: `Our Circle` → **Register app**. (Skip Firebase Hosting.)
13. Firebase shows a block of code with `firebaseConfig = { apiKey: "...", ... }`. Keep that page open.
14. On GitHub, open your `our-circle` repository → file `config.js` → click the **pencil** (Edit).
15. Replace each `PASTE_...` value with the matching value from Firebase:
    `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.
    Keep the quotes. Click **Commit changes**.
16. Wait a minute, then open your app address again (refresh twice). The demo banner is gone and you'll see a sign-in screen.

> These Firebase values are safe to be public. What protects your family is the rules you pasted in steps 8 and 11.

---

## Part 3 — Set up your family (10 min)

1. On your app, tap **Create account** with your email and a password (or **Continue with Google**).
2. Fill in **Start your family circle**:
   - Family name: `The Proctors`
   - Your first name: `Spencer`
   - Your household: `Spencer & Jeana`
3. You land on **Family settings**. For each household tap **Add household**, then **Add a person** in it:
   - `Spencer & Jeana` → add Jeana
   - `Jamison, Sophi & Jack` → Jamison, Sophi, and Jack (check **Young child without a phone**)
   - `Braelyn & Romney` → Braelyn, Romney
   - `Colsen`, `McKay`, `Leah` → one person each
   Add birthdays as you go if you know them.
4. Tap **Invite** next to each person (not Jack). Tap **Share link** and text it to them. Each link works once and signs them in as that person.
5. When someone opens their link, they create a login and land in the family, already set up with their name and birthday.

---

## Part 4 — Put it on everyone's phone

Use the app's own address, **https://our-circle-3da6a.web.app**.

- **iPhone:** open the app address in **Safari** → tap **Share** → **Add to Home Screen** → **Add**.
- **Android:** open it in **Chrome** → menu (⋮) → **Install app** (or **Add to Home screen**).

It then opens full-screen like a regular app.

---

## How things work

- **Family tab:** your household on the left, every other household on the right. **Message** talks to the whole household; tapping one photo messages just that person. **Message everyone** goes to the whole family; **New group** makes things like a siblings-only chat.
- **Coming up:** trips and family events anyone can add or edit (the pencil).
- **Birthdays & big days:** everyone adds their own on **My page** (birthday, anniversary, graduation, mission, baptism, and so on). On the day, a card appears for the whole family with a one-tap message.
- **Weekly check-in:** if you haven't messaged a household in 7 days, you get a card on the Family tab. Change it to 3 days, 2 weeks or monthly on **My page**.
- **Album:** share photos and videos with everyone. Originals are uploaded untouched; anyone can **Download original**.
- **Journal:** private to each person. Pick Daily Journal, Gratitude, Spiritual Impressions or Leaving a Legacy, or **Edit layout** to make your own (add `[3]` after a section name for a numbered list). Tap the mic, or the microphone on your phone keyboard, to speak.
- **Daily journal reminder:** **My page** → **Daily journal reminder** → pick a time → **Add**, then open the downloaded file to put a repeating reminder in your phone's calendar.
- **Printed book:** Journal → **Make a printed book** → pick dates and page size → **Preview** → **Print / Save as PDF**. Upload that PDF to Blurb using the same page size (check Blurb's current size and margin guide first).
- **Kids:** parents add a child on **My page** → **Add a child's profile**. When the child gets a phone, tap **Invite** next to their name and the profile becomes theirs.

## Privacy, plainly

- Only people with an invite can see anything in your family.
- Journals are stored under each person's own account. The app's rules block everyone else, including other family members and organizers.
- One honest caveat: as the owner of the Firebase project, you could technically open the database in the Firebase console. Before offering this to other families, the next step is encrypting journals on the phone so not even the app owner can read them.

## What's next (not built yet)

1. **Push notifications** for nudges and new messages, so reminders arrive even when the app is closed. This needs a small Firebase server function; for now nudges show when you open the app.
2. **Journal encryption** (see above).
3. **Billing and a sign-up flow** for other families. The app already keeps each family completely separate, so other families can start their own circle with the same setup today.

## Hosting on Firebase (the app's own address)

The app's home is **https://our-circle-3da6a.web.app**. It has its own address so no other website can read its saved sign-in, and it sends strict security settings to the browser.

The old GitHub Pages address (`…github.io/our-circle`) still works. Once the new address is live, it clears its saved data and sends people (and old invite links) to the new one.

**One-time setup, so GitHub publishes to Firebase automatically** (10 minutes):
1. Go to **console.cloud.google.com**, pick project `our-circle-3da6a`, then **IAM & Admin → Service Accounts → Create service account**.
   - Name it `github-deploy`, then **Create and continue**.
   - Role: **Firebase Hosting Admin**, then **Continue**, then **Done**.
2. Click the new account, open the **Keys** tab, then **Add key → Create new key → JSON → Create**. A file downloads.
3. On GitHub, open the `our-circle` repository → **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `FIREBASE_SERVICE_ACCOUNT`
   - Value: open the downloaded file in TextEdit or Notepad, copy all of it, and paste it in. Click **Add secret**.
4. Delete the downloaded file and empty the trash. GitHub keeps the only copy it needs.
5. Every change to `main` now publishes itself. To watch it, open the **Actions** tab and look for **Deploy to Firebase Hosting**. A green check means it's live.

**If the deploy fails** with a permission message, add the role **Service Usage Consumer** to the same service account (IAM & Admin → IAM → pencil next to `github-deploy` → Add another role), then click **Re-run jobs**.

## Face ID sign-in (one-time server setup)

**Sign in with Face ID** uses a small Firebase server function (`functions/`). It checks the Face ID proof from the phone and signs you in. Set it up once, from Google's browser terminal. Nothing gets installed on your computer.

1. Open **https://console.cloud.google.com/?project=our-circle-3da6a&cloudshell=true**. A terminal opens at the bottom of the page. Click **Authorize** if asked.
2. Paste this whole block and press Enter. It takes about 5 minutes.

```bash
gcloud config set project our-circle-3da6a
gcloud services enable cloudfunctions.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com run.googleapis.com iamcredentials.googleapis.com
gcloud iam service-accounts create passkey-fn --display-name="Our Circle Face ID sign-in" || true
echo "Waiting a minute for Google to finish creating the account..."; sleep 60
gcloud projects add-iam-policy-binding our-circle-3da6a --member="serviceAccount:passkey-fn@our-circle-3da6a.iam.gserviceaccount.com" --role="roles/datastore.user" --condition=None
gcloud iam service-accounts add-iam-policy-binding passkey-fn@our-circle-3da6a.iam.gserviceaccount.com --member="serviceAccount:passkey-fn@our-circle-3da6a.iam.gserviceaccount.com" --role="roles/iam.serviceAccountTokenCreator"
rm -rf ~/our-circle && git clone https://github.com/techsp1977-lang/our-circle.git ~/our-circle && cd ~/our-circle/functions && npm ci && cd ..
npx --yes firebase-tools@15.34.2 deploy --only functions --project our-circle-3da6a
```

3. It's done when the last lines say **Deploy complete!** If it asks how many days to keep container images, press Enter (1 day).
4. Check that both roles are in place. These two lines should print `roles/datastore.user` and `roles/iam.serviceAccountTokenCreator`. If either is missing, run its line from step 2 again.

```bash
gcloud projects get-iam-policy our-circle-3da6a --flatten="bindings[].members" --filter="bindings.members:passkey-fn@" --format="value(bindings.role)"
gcloud iam service-accounts get-iam-policy passkey-fn@our-circle-3da6a.iam.gserviceaccount.com --format="value(bindings.role)"
```

**If it says you're not logged in**, run `npx --yes firebase-tools@15.34.2 login --no-localhost`, follow the link, paste the code back in, then run the last line again.

**If it says the build failed because of a missing permission**, run these two lines, then the last line again:

```bash
PN=$(gcloud projects describe our-circle-3da6a --format='value(projectNumber)')
gcloud projects add-iam-policy-binding our-circle-3da6a --member="serviceAccount:${PN}-compute@developer.gserviceaccount.com" --role="roles/cloudbuild.builds.builder" --condition=None
```

The function runs as its own account, `passkey-fn`. That account can only use Face ID records and sign people in; it can't publish the site or change settings.

After a change to `functions/`, run the last two lines of step 2 again. Changes to the app itself still publish automatically.

## Message notifications (one-time server setup)

Phone notifications for new messages use a second server function, `notify`, which runs as its own account, `notify-fn`. That account can only use the database. In Cloud Shell (**https://console.cloud.google.com/?project=our-circle-3da6a&cloudshell=true**), paste:

```bash
gcloud config set project our-circle-3da6a
gcloud iam service-accounts create notify-fn --display-name="Our Circle message notifications" || true
echo "Waiting a minute for Google to finish creating the account..."; sleep 60
gcloud projects add-iam-policy-binding our-circle-3da6a --member="serviceAccount:notify-fn@our-circle-3da6a.iam.gserviceaccount.com" --role="roles/datastore.user" --condition=None --format=none
gcloud projects get-iam-policy our-circle-3da6a --flatten="bindings[].members" --filter="bindings.members:notify-fn@" --format="value(bindings.role)"
rm -rf ~/our-circle && git clone https://github.com/techsp1977-lang/our-circle.git ~/our-circle && cd ~/our-circle/functions && npm ci && cd ..
npx --yes firebase-tools@15.34.2 deploy --only functions --project our-circle-3da6a
```

The fifth line should print `roles/datastore.user`. It's done when it says **Deploy complete!**

Then each person turns notifications on for each phone: **My page → Notifications → New messages on this phone → Turn on**. On iPhone this only works in the Home Screen app (iOS 16.4 or later). Signing out of a phone stops its notifications. **Alerts inside the app** turns the in-app banner on or off.

## Plans and payments (Stripe)

**One plan:** $59.99 a year per family, with 25 GB for photos and videos.
- New circles get a 30-day free trial. The circle's organizer pays; everyone else joins free.
- When a plan ends or storage is full, only new photo and video uploads pause. Everything else keeps working.
- **Nothing is limited until you turn plans on** in Admin (`#/admin`).

It uses the same Stripe account as Yardage Book (same business, EIN and bank), with its own products, webhook and key. Do everything in Stripe's **Test mode** first (the toggle at the top right of the Stripe dashboard), then repeat steps 1 to 4 in live mode when you're ready to charge.

### 1. Stripe: create the plan (3 min)
1. Stripe → **Product catalog** → **Add product**.
   - Name: `Our Circle Family`. Price: `59.99` USD, **Recurring**, **Yearly**. Save.
   - If the product is already there at an older price, open it, add the `59.99` yearly price and archive the old one.
2. Open the product and copy the new **price ID** (starts with `price_`). You'll paste it in step 6.
3. Archive `Our Circle Family Plus` if it exists.

Checkout stays closed if the Stripe price isn't exactly $59.99 a year, so nobody is charged an amount the app didn't show.

### 2. Stripe: turn on the billing page (1 min)
Our Circle makes its own setup for Stripe's billing page, for changing cards, seeing invoices and cancelling, the first time an organizer taps **Manage billing**. The account's default billing page stays as Yardage Book has it. Stripe only needs the billing page switched on once:
1. **Settings → Billing → Customer portal**.
2. If there's an **Activate** (or **Activate test link**) button, click it. Otherwise it's already on.
3. **Don't add the Our Circle products** to this default page. Our Circle handles its own.

### 3. Stripe: a key that can only do what Our Circle needs (3 min)
1. **Developers → API keys → Create restricted key**, named `Our Circle`.
2. Set these permissions to **Write**:
   - Checkout Sessions
   - Customer portal
   - Customers
   - Subscriptions (deleting a circle pauses or ends its plan)
3. Set this to **Read**:
   - Prices
4. Create the key. Keep the page open, because you'll paste the key (`rk_…`) in step 6. Never paste it into a chat or a file.

### 4. Stripe: tell Our Circle about payments (3 min)
1. **Developers → Webhooks → Add endpoint**.
   - URL: `https://us-central1-our-circle-3da6a.cloudfunctions.net/stripeWebhook`
   - Events:
     - `checkout.session.completed`
     - `customer.subscription.created`
     - `customer.subscription.updated`
     - `customer.subscription.deleted`
     - `invoice.paid`
     - `charge.refunded`
2. Save, then click **Reveal** under **Signing secret** (`whsec_…`). You'll paste it in step 6.

### 5. Google Cloud: the account the payment functions run as (3 min)
In Cloud Shell (**https://console.cloud.google.com/?project=our-circle-3da6a&cloudshell=true**):

```bash
gcloud config set project our-circle-3da6a
gcloud services enable cloudscheduler.googleapis.com eventarc.googleapis.com pubsub.googleapis.com secretmanager.googleapis.com
gcloud iam service-accounts create billing-fn --display-name="Our Circle plans and payments" || true
echo "Waiting a minute for Google to finish creating the account..."; sleep 60
for r in roles/datastore.user roles/eventarc.eventReceiver roles/run.invoker roles/storage.objectViewer; do gcloud projects add-iam-policy-binding our-circle-3da6a --member="serviceAccount:billing-fn@our-circle-3da6a.iam.gserviceaccount.com" --role=$r --condition=None --format=none; done
PN=$(gcloud projects describe our-circle-3da6a --format='value(projectNumber)')
gcloud projects add-iam-policy-binding our-circle-3da6a --member="serviceAccount:service-${PN}@gs-project-accounts.iam.gserviceaccount.com" --role=roles/pubsub.publisher --condition=None --format=none
gcloud projects get-iam-policy our-circle-3da6a --flatten="bindings[].members" --filter="bindings.members:billing-fn@" --format="value(bindings.role)"
```

The last line should list four roles: `datastore.user`, `eventarc.eventReceiver`, `run.invoker` and `storage.objectViewer`.

Deleting a circle (Family settings → Circle → Delete this circle) moves it to the trash for 30 days: it disappears
for everyone (their access is set aside), a paid plan is paused, and its owners can restore it from Your circles.
The nightly `billingDaily` job erases circles whose 30 days are up (an owner can also choose "Erase now"), which
removes the circle's photo and video files. For that the `billing` functions need to delete files in the photo
bucket (and only there):

```bash
gcloud storage buckets add-iam-policy-binding gs://our-circle-3da6a.firebasestorage.app --member="serviceAccount:billing-fn@our-circle-3da6a.iam.gserviceaccount.com" --role="roles/storage.objectUser" --format=none
```

### 6. Put the keys in place and deploy (about 8 min)
Still in Cloud Shell:

```bash
rm -rf ~/our-circle && git clone https://github.com/techsp1977-lang/our-circle.git ~/our-circle && cd ~/our-circle/functions && npm ci && cd ..
npx --yes firebase-tools@15.34.2 functions:secrets:set STRIPE_SECRET_KEY --project our-circle-3da6a
npx --yes firebase-tools@15.34.2 functions:secrets:set STRIPE_WEBHOOK_SECRET --project our-circle-3da6a
npx --yes firebase-tools@15.34.2 deploy --only functions --project our-circle-3da6a
```

- Each `secrets:set` asks for a value. Paste the `rk_…` key, then the `whsec_…` secret. Nothing shows as you paste; press Enter.
- The deploy asks two questions:
  - **STRIPE_PRICE_FAMILY:** the $59.99 price ID.
  - **OWNER_EMAILS:** the email you sign into Our Circle with. That's who can open Admin.
- It's done at **Deploy complete!** If it asks how many days to keep container images, press Enter.

### 7. Publish the rules
Paste `firestore.rules` into Firestore → Rules and `storage.rules` into Storage → Rules, and **Publish** both.

### 8. Try it (Test mode)
1. Open **https://our-circle-3da6a.web.app/#/admin**. You'll see the numbers and the **Plans are OFF** switch. My page shows an **Admin** link from then on.
2. Tap **Recount storage** once. It adds up the photos already stored.
3. In **Circles**, tap **Give free plan** on your own family circles.
4. As an organizer of a test circle: **Family settings → Plan & billing → Start the family plan**. Pay with Stripe's test card `4242 4242 4242 4242` (any future date, any 3 digits). Back in the app, the plan shows within a minute, and Admin shows the payment.

### 9. Going live
1. Switch Stripe to live mode and repeat steps 1 to 4. You'll get a live price ID, a live restricted key and a live webhook secret.
2. Repeat step 6, entering the live values. Delete `functions/.env.our-circle-3da6a` first if you want the deploy to ask for the price ID again.
3. When you're ready, open **Admin → Plans → Turn on**.

## Updating the app later

Edit or replace files in the GitHub repository. Changes are published to the app's address automatically (Actions tab) and appear within a minute or two; on phones, closing and reopening the app picks them up.

**If `firestore.rules` or `storage.rules` change**, GitHub alone doesn't apply them. Open each one, copy all of it, and paste it into Firebase (**Firestore Database → Rules**, and **Storage → Rules**), then click **Publish**.

The `tests` folder checks those rules on a computer before you publish them. With Node and Java installed, open that folder in a terminal and run `npm install`, then `npm test`. Every line should be a ✔. The tests run a copy of Firebase on the computer and never touch your real family data.

## Year in review video: one-time photo and song setting (2 min)

The Year in review video (☰ menu, or the Album page) plays without this. The photo storage has to allow Our
Circle's own web addresses to read files into the video, for three things: **saving** the video, playing **songs
added for the family**, and reading the dates of photos shared before each photo's date was saved (so they land in
the right month). In Cloud Shell (open console.cloud.google.com, pick the project, click the `>_` icon at the top):

```bash
printf '[{"origin":["https://ourcircle.spencerproctor.com","https://our-circle-3da6a.web.app","https://our-circle-3da6a.firebaseapp.com"],"method":["GET"],"maxAgeSeconds":3600}]' > cors.json
```

```bash
gcloud storage buckets update gs://our-circle-3da6a.firebasestorage.app --cors-file=cors.json
```

If Our Circle ever moves to another web address, add it to the list in the first line and run both again.

This doesn't change who can see any photo or song. It only lets Our Circle's own pages use the files a person can
already open.


## Add from the Photos app (one-time setup)

**Android** needs nothing: once Our Circle is on the Home Screen, it's in the Share menu of Photos and Gallery.
People pick an album (or make a new one) and the photos upload like ones picked in the app.

**iPhone** doesn't let web apps into the Share menu, so it uses an Apple Shortcut, "Add to Our Circle". The
shortcut sends each photo to a server function, `shareIn`, with the person's own key (from **My page → Settings →
Photos app**). The function runs as its own account, `sharein-fn`, which can only use the database and add files
to the photo storage.

### 1. The server account (2 min)
In Cloud Shell (**https://console.cloud.google.com/?project=our-circle-3da6a&cloudshell=true**):

```bash
gcloud config set project our-circle-3da6a
gcloud iam service-accounts create sharein-fn --display-name="Our Circle add from Photos" || true
echo "Waiting a minute for Google to finish creating the account..."; sleep 60
gcloud projects add-iam-policy-binding our-circle-3da6a --member="serviceAccount:sharein-fn@our-circle-3da6a.iam.gserviceaccount.com" --role="roles/datastore.user" --condition=None --format=none
gcloud storage buckets add-iam-policy-binding gs://our-circle-3da6a.firebasestorage.app --member="serviceAccount:sharein-fn@our-circle-3da6a.iam.gserviceaccount.com" --role="roles/storage.objectCreator" --format=none
gcloud projects get-iam-policy our-circle-3da6a --flatten="bindings[].members" --filter="bindings.members:sharein-fn@" --format="value(bindings.role)"
```

The last line should print `roles/datastore.user`. Then deploy the two functions:
`npx firebase-tools deploy --only functions:shareKey,functions:shareIn --project our-circle-3da6a`

### 2. Make the shortcut (10 min, on an iPhone, once)
1. On **My page → Settings → Photos app**, tap **Set up**, then **Copy** your key.
2. Open the **Shortcuts** app, tap **+**. Name it **Add to Our Circle** (tap the name at the top).
3. Tap the **ⓘ** button at the bottom and turn on **Show in Share Sheet**. Tap **Done**.
4. At the top it says "Receive **Any** input from **Share Sheet**". Tap **Any**, choose only **Images** and
   **Media**. Tap "If there's no input" and pick **Stop and Respond**.
5. Add these actions in order (search for each name in the bar at the bottom):
   - **Text**. Paste your key into it.
   - **Get Contents of URL**. URL: `https://us-central1-our-circle-3da6a.cloudfunctions.net/shareIn`. Tap the
     arrow: Method **POST**, Request Body **Form**. Add a **Text** field: key `key`, value: the **Text** magic
     variable (tap the value, then **Select Variable**, then the Text action).
   - **Split Text**. Split **Contents of URL** by **New Lines**.
   - **Choose from List**. List: **Split Text**. Prompt: `Which album?`
   - **If**. **Chosen Item** **begins with** `New album`.
     - Inside the If: **Ask for Input**, Text, prompt `Album name (or leave blank)`, then **Set Variable**
       named `Name` to **Provided Input**.
     - After **Otherwise**: **Set Variable** `Name` to **Chosen Item** (it's ignored for an album that exists).
   - **Repeat with Each** item in **Shortcut Input**. Inside it:
     - **Get Contents of URL**: the same URL, Method **POST**, Request Body **Form**, with four fields:
       `key` (Text) = **Text**, `album` (Text) = **Chosen Item**, `name` (Text) = **Name**,
       `file` (**File**) = **Repeat Item**.
     - **If** **Contents of URL** **does not contain** `Added` → **Show Alert** with **Contents of URL**.
   - After the Repeat: **Show Notification** `Added to Our Circle`.
6. Back at the Text action with your key, long-press it, tap **Add to Import Questions** (or open the ⓘ panel →
   Setup → Import Questions → **Add**, and pick the Text action). Question: `Paste your Our Circle key (My page →
   Settings → Photos app)`. That way each person is asked for their own key when they add it.
7. Try it: in Photos, select a photo, tap **Share**, **Add to Our Circle**, pick an album.
8. Share it: in Shortcuts, long-press the shortcut → **Share** → **Copy iCloud Link**. Send that link to Claude to
   put in the app (`SHORTCUT_URL` in `photoshare.js`). The link holds no key, so it's safe to share.

The link is in the app (`SHORTCUT_URL`), so everyone with an iPhone sees the setup on My page. If the shortcut is
ever rebuilt, share the new link the same way (with the key box emptied first) and update it.

**Turning it off:** My page → Settings → Photos app → **Set up** → **Turn off** stops that person's key on every
phone. Setting it up again gives a new key (paste it into the shortcut: open Shortcuts, tap ⋯ on the shortcut, and
replace the key in the Text action).

Videos over 30 MB can't go through the shortcut (a server limit); it says so and they can be added in the app.
