# Guide: Website Traffic Tracking for Public GitHub Repositories

A complete guide to tracking visitors on websites hosted directly from public GitHub repositories (e.g., GitHub Pages, static landing pages, educational web apps), featuring the live implementation for **ClassBox Hub** (`classbox.github.io`).

---

## 1. Quick Reference: ClassBox Implementation Details

The live classroom hub at `c:\tools\index.html` is configured with **GoatCounter**.

* **Live Site:** [https://classbox.github.io/](https://classbox.github.io/) (and [https://classbox.github.io/tools/](https://classbox.github.io/tools/))
* **Analytics Dashboard:** [https://classbox.goatcounter.com](https://classbox.goatcounter.com)
* **Single-Browser Toggle URLs (to exclude your own computer without blocking colleagues):**
  - Hash URL: `https://classbox.github.io/#toggle-goatcounter`
  - Subpath URL: `https://classbox.github.io/tools/#toggle-goatcounter`
  - Query parameter fallback: `https://classbox.github.io/?toggle-goatcounter`
* **Storage Key:** `localStorage.getItem('skipgc') === 't'`

---

## 2. Why Public Repositories Are Safe for Tracking

A common concern when working with open-source and public repositories is:

> *"If my repository is public, won't my tracking code or API keys be exposed?"*

### The Short Answer
**Yes, it will be visible in the code, but it is completely safe.**

### The Explanation
Client-side analytics tools like **Google Analytics 4 (GA4)**, **GoatCounter**, or **Cloudflare Analytics** do not use private secret API keys. They use a public **Measurement ID / Site Code** (e.g. `classbox` or `G-XXXXXXXXXX`).

Because web browsers must download your HTML and JavaScript to render the page and send pageview events:
* Anyone visiting *any* website on the internet can simply press `F12` or right-click **View Page Source** to see tracking IDs.
* These IDs are intended to be public write-only identifiers—they allow sending pageview pings to your dashboard, but they **cannot** be used to read your private stats, delete data, or modify your account.

---

## 3. The Active Implementation: GoatCounter on ClassBox

### Why GoatCounter Fits Public GitHub Pages
1. **100% Free** for personal and non-commercial projects.
2. **Cookie-Free & GDPR-Compliant:** Does not track personal data, so no intrusive cookie banners or consent popups are needed.
3. **Ad-Blocker Resistant:** Ad blockers block standard trackers like Google Analytics, missing 20–40% of tech-literate visitors. GoatCounter is rarely blocked.
4. **Lightweight:** Tiny script (~3 KB) with virtually zero performance impact.

---

### Step-by-Step Breakdown of What Was Added to `index.html`

#### 1. Opt-Out Toggle in `initApp()`
Because the hub uses URL hashes to switch tools (e.g. `#games/jeopardy/jeopardy.html`), the toggle check runs *before* the router rewrites the URL hash:

```javascript
// Check for GoatCounter opt-out toggle BEFORE loadToolFromUrl overwrites the URL hash
const urlParams = new URLSearchParams(window.location.search);
if (window.location.hash === '#toggle-goatcounter' || urlParams.has('toggle-goatcounter')) {
    if (localStorage.getItem('skipgc') === 't') {
        localStorage.removeItem('skipgc');
        alert('GoatCounter tracking is now ENABLED for this browser.');
    } else {
        localStorage.setItem('skipgc', 't');
        alert('GoatCounter tracking is now DISABLED for this browser.');
    }
    history.replaceState(null, '', window.location.pathname);
}
```

#### 2. Tracking Hash-Route Changes in `loadTool()`
The Hub loads tools in an `<iframe>` without reloading the page. Whenever a user clicks on a new game or tool, an event is sent to GoatCounter:

```javascript
// Track tool switch in GoatCounter (on subsequent switches after initial page load)
if (historyMode !== 'replace' && typeof window.goatcounter?.count === 'function') {
    window.goatcounter.count({
        path: location.pathname + '#' + url,
        title: title
    });
}
```

#### 3. Main GoatCounter Snippet (before `</body>`)
Placed right before the closing `</body>` tag:

```html
<!-- GoatCounter Analytics (tracks classbox.github.io & skips browser if opted out via #toggle-goatcounter) -->
<script>
    window.goatcounter = {
        // Only track on live production domain and only if browser has not opted out
        no_onload: localStorage.getItem('skipgc') === 't' || window.location.hostname !== 'classbox.github.io',
        path: function(p) {
            return location.pathname + location.hash;
        }
    };
</script>
<script data-goatcounter="https://classbox.goatcounter.com/count"
        async src="//gc.zgo.at/count.js"></script>
```

---

## 4. How to Exclude Your Own Visits (While Still Tracking Colleagues)

### The Problem with IP Blocking
If you use GoatCounter's IP blocklist in settings, you will block your entire school/office network, meaning none of your colleagues' visits will be tracked.

### The Solution: Browser `localStorage` Flag
Instead of blocking by IP address, we block by **device/browser**:

1. Open your browser and navigate to:
   ```text
   https://classbox.github.io/#toggle-goatcounter
   ```
   *(or `https://classbox.github.io/tools/#toggle-goatcounter` / `https://classbox.github.io/?toggle-goatcounter`)*
2. A browser alert will immediately appear:
   > **"GoatCounter tracking is now DISABLED for this browser."**
3. Your browser stores `skipgc = 't'`. Whenever you open or test the live site from this device:
   - `window.goatcounter.no_onload` becomes `true`.
   - Your visits are silently discarded.
4. **Colleagues in your office** do not have this key set in their browsers, so all of their visits are recorded normally.
5. If you ever want to re-enable tracking on your device to test if events are firing, visit the same toggle URL again:
   > **"GoatCounter tracking is now ENABLED for this browser."**

---

## 5. Domain Protection (Preventing Forks & Localhost Data Pollution)

Because the repository is public on GitHub (`https://github.com/classbox/tools`), anyone can fork or clone the repository and run it locally or on their own GitHub Pages.

Our configuration includes:
```javascript
window.location.hostname !== 'classbox.github.io'
```
* **Local Testing (`localhost` / `file://`):** Automatically ignored by GoatCounter.
* **Forks (e.g. `anotheruser.github.io/tools`):** Script does not fire because the hostname does not match `classbox.github.io`.
* **GoatCounter Dashboard Setting (Optional Extra):** In your GoatCounter dashboard at [https://classbox.goatcounter.com](https://classbox.goatcounter.com) under **Settings → Domain**, you can also set the allowed domain to `classbox.github.io` for server-side rejection of foreign domains.

---

## 6. Alternative Option: Google Analytics 4 (GA4)

If you ever need deep funnel analysis, demographic insights, or user flow diagrams:

### Step 1: Create Your Account & Property
1. Navigate to [Google Analytics](https://analytics.google.com/).
2. Click **Admin** > **Create** > **Property**.
3. Choose **Web**, enter your URL (`https://classbox.github.io`), and note your **Measurement ID** (`G-XXXXXXXXXX`).

### Step 2: Add Tracking to HTML `<head>`
```html
<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX"></script>
<script>
  // Only track on the live domain
  if (window.location.hostname === "classbox.github.io") {
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());

    gtag('config', 'G-XXXXXXXXXX');
  }
</script>
```

---

## 7. Alternative Option: Hiding IDs via GitHub Actions Secrets

If you use a build framework (such as Vite, Next.js, Astro, or Jekyll) and prefer zero tracker IDs in your Git history:

1. In GitHub: **Settings → Secrets and variables → Actions → New repository secret**.
2. Name: `ANALYTICS_ID`, Value: `classbox` (or `G-XXXXXXXXXX`).
3. Inject the secret in `.github/workflows/deploy.yml`:
   ```yaml
   - name: Build site
     env:
       SITE_ANALYTICS_ID: ${{ secrets.ANALYTICS_ID }}
     run: npm run build
   ```

---

## 8. Summary Comparison

| Tool | Privacy & Cookies | Setup Complexity | Blocked by Ad-blockers? | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **GoatCounter** *(Active)* | 100% Cookie-free (no banner needed) | Very Low (1 snippet + local toggle) | Rarely | Documentation, educational hubs, GitHub Pages |
| **Google Analytics (GA4)** | Uses cookies (requires banner in EU) | Low (paste snippet) | Yes (~20–40% users) | In-depth funnels, events, user paths |
| **Cloudflare Analytics** | Cookie-free | None to Very Low | Rarely | Fast overview with custom domains |
