# Deploy LSM Forms Maker

You need a GitHub account, a Supabase account, and a Vercel account that can import your GitHub repository. You can do every step in your browser. Use a new repository and Supabase project dedicated to the department.

## What staff can do

Anyone with the site URL can fill out a blank Food Orders, Party Bill, or Changes Form and print it. In **Saved forms**, a staff member can sign in, save a named copy of the active tab and reopen it on another device. Each account sees only its own copies. Saving again creates a new copy. Unsaved entries disappear on refresh. Staff should save each tab they need and sign out before leaving a shared device.

## 1. Put the files on GitHub

1. On Windows, right-click the ZIP and select **Extract All**. Open the extracted folder until you see `vercel.json`.
2. On GitHub, select **New repository**. Name it `lsm-department-forms`, choose **Private**, check **Add a README file** to initialize the repository, and create it.
3. In the repository, select **Add file → Upload files**. Drag the extracted **contents** into the upload area, including both folders. Replace the starter README with the one supplied. Commit to `main`.
4. At the repository's top level, verify this file list. If the upload landed inside an extra folder, use that folder as the Root Directory in Vercel.

| File | Purpose |
| --- | --- |
| site/index.html | All three editors, previews, embedded logos, food packages and print layouts |
| site/saved-forms.js | Staff sign-in, save and reopen controls |
| supabase/setup.sql | Saved copies table and per-account access rules |
| build.mjs | Builds the static site and writes its public connection settings |
| vercel.json | Sets the build command, output folder, and old HTML URL redirect |
| README.md | These instructions |

[GitHub file upload guide](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository)

## 2. Set up Supabase

1. Go to [Supabase Dashboard](https://supabase.com/dashboard). Select **New project**, choose your organization, enter a project name and database password, and choose a region. Keep the database password in your password manager. Wait for the project to finish provisioning.
2. Open **SQL Editor → New query**. On GitHub, open `supabase/setup.sql` and copy its raw contents. Paste the complete script into the editor and select **Run**. Check **Table Editor → public → lsm_form_copies**. An empty table is expected.
3. In the project’s **Data API** settings, ensure the Data API is enabled and the exposed schemas include `public`. The website uses that API to reach the table.
4. Under **Authentication → Sign In / Providers**, enable email/password sign-in. Turn off **Allow new users to sign up** in the signup settings and leave anonymous sign-ins off. Save the settings.
5. Open **Authentication → Users → Add user → Create new user**. Enter a staff email and password and select **Auto Confirm User** if available. Create one confirmed account per staff member. Provide the credentials privately. Use **Create new user** for this workflow so staff can sign in with the password you set.
6. Open the project’s **Connect** dialog and copy the **Project URL**. Under **Settings → API Keys**, copy the **Publishable key** beginning with `sb_publishable_`. Create a publishable key there if your project has only legacy keys. Both values must come from the same project. The build puts these values in a browser-readable file. Keep database passwords and secret or service-role keys out of GitHub and Vercel for this app.

[Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys) · [Email and password authentication](https://supabase.com/docs/guides/auth/passwords) · [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)

## 3. Deploy with Vercel

1. Sign in to [Vercel](https://vercel.com/new) and select **Add New → Project**. Connect GitHub. If your private repository does not appear, configure the Vercel GitHub App to allow access to this repository. Select **Import** beside `lsm-department-forms`.
2. Choose **Other** as the framework preset. Set **Root Directory** to the folder containing `vercel.json` (normally the repository root). The included configuration supplies **Build Command** `node build.mjs` and **Output Directory** `dist`. No package installation is needed.
3. Before clicking Deploy, expand **Environment Variables** and add both names exactly as written. Apply them to **Production**. For Preview deployments, configure both values for Preview as well, using a separate test project if previews should hold test data.

| Name | Value to paste |
| --- | --- |
| SUPABASE_URL | Your HTTPS Project URL, such as https://YOUR-PROJECT-REF.supabase.co |
| SUPABASE_PUBLISHABLE_KEY | The complete sb_publishable_ key from that project |

4. Select **Deploy**. When the deployment is ready, select **Visit** and copy the production URL. Share this URL with staff.
5. In Supabase, open **Authentication → URL Configuration**, set **Site URL** to the production HTTPS address, and save it. The included staff login uses a password directly.

[Vercel Git deployments](https://vercel.com/docs/deployments/git) · [Vercel environment variables](https://vercel.com/docs/environment-variables)

## 4. Check the deployed site

1. Open **LSM Food Orders**. Enter a sample client and nickname. Add **Food Package 2**. Verify **Cheesy Burger McDo** appears, the nickname is bold, and the entries sit in the middle of their cells.
2. Open **Saved forms** and sign in as a test staff member. Give the copy a name and choose **Save current tab as a copy**. Refresh the page, sign back in and reopen it. Check the client, nickname, items, and quantity.
3. Sign out. Sign in with a second confirmed staff account and verify that the first account’s copy is absent. Use fictitious entries for these tests.
4. In **Party Bill**, enter a custom item with quantity 10 and unit price ₱200, a ₱500 party fee and a ₱300 food down payment under Others. Expect **₱2,000 total food**, **₱2,500 total party bill**, and **₱1,700 amount to be paid**.
5. Use **Print / Save as PDF**. Check Food Orders at **8.5 × 13 in** (216 × 330 mm). Check Party Bill on **A4** and Changes Form as two copies on **one A4 sheet**. Use 100% scale, disable browser headers and footers, and review the preview before printing.

## Updating the website

Edit the source in GitHub, then commit to the connected production branch (normally main). Vercel builds a new deployment. If you change a Vercel environment variable, redeploy for the new setting to take effect. Saved copies stay in Supabase. Each copy records the form inputs. Package descriptions and bill calculations use the current website version when reopened. For an exact historical printout, save the completed form as a PDF.

## If something goes wrong

| Symptom | What to check |
| --- | --- |
| Build fails with an invalid URL or missing key | Check both environment variable names, the selected environment, HTTPS URL, and publishable key. Redeploy. |
| Site opens to a 404 | Verify Vercel's Root Directory contains vercel.json, build.mjs and site/. Confirm the output directory is dist. |
| Invalid login or email unconfirmed | Check the email provider is enabled, the account exists and is confirmed, and the URL/key belong to its project. |
| Login works but the list or save fails | Run setup.sql in the same project. Check the Data API and exposed schema. Keep the supplied permission rules enabled. |
| Sign-in has expired | Sign back in in the same tab before refreshing. The open form stays available. |
| A colleague cannot see your copy | Copies belong to individual staff accounts. To share a finished form, use Print / Save as PDF. |
