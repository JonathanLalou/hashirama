# **Hashirama Image Saver**

Hashirama is a Chromium extension that discovers and downloads images displayed by the current webpage. It is designed for image-heavy pages, including manga and comic readers, galleries, and pages that load images dynamically.

The extension uses a browser side panel to configure a download session, monitor discovery progress, and stop collection when finished.

## **Features**

- **Dynamic image discovery** — scans images as they appear, including content added after the page has loaded.
- **Multiple image sources** — detects images referenced by standard image elements and CSS backgrounds.
- **Blob URL support** — captures image `Blob` objects created by page JavaScript, including short-lived `blob:` URLs.
- **Automatic scrolling** — optionally scrolls the page to trigger lazy-loaded content and discover images further down.
- **Ordered downloads** — processes discovered images in sequence and assigns numbered filenames.
- **Filename prefix** — optionally adds a prefix to generated filenames.
- **File-size filters** — set minimum and maximum image sizes in bytes.
- **Extension filters** — choose the image extensions to accept, such as `jpg`, `png`, `webp`, or `gif`.
- **Live progress** — displays the number of discovered images in the side panel.
- **Session continuity across tabs** — an active session can be inherited by a new tab opened from the current tab.
- **Console diagnostics** — logs discovery, processing, and download errors to the browser developer console.

> **Note:** The counter is a discovery counter. It reports how many image candidates Hashirama has found; it is not, by itself, a count of successfully completed downloads.

## **Requirements**

- Google Chrome or another Chromium-based browser that supports Manifest V3 and the Side Panel API.
- Permission to install an unpacked extension.
- The extension's source files, including `manifest.json`, kept together in the `src` directory.

## **Installation**

Hashirama is currently installed manually in Developer mode.

1. Download or clone the project and extract it if it is an archive.
2. Open Chrome and navigate to `chrome://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked**.
5. Select the project's `src`**&#x20;directory** — the directory that contains `manifest.json`.
6. Confirm that **Hashirama Image Saver** appears in the extensions list.
7. If Chrome does not show the Hashirama toolbar icon, open the Extensions menu and pin Hashirama.

When installing an updated version, replace the extension files with the updated files and click **Reload** on the extension's card at `chrome://extensions`.

## **How to use**

1. Open the webpage containing the images you want to save.
2. Click the Hashirama toolbar icon to open its side panel.
3. Configure the options described below.
4. Click **Start saving**.
5. Leave the page open while Hashirama discovers and processes images. If automatic scrolling is enabled, the page will scroll to reveal additional content.
6. Watch the **Discovered** counter in the side panel.
7. Click **Stop saving** when you have reached the end of the content or no longer want to collect images.

Downloaded files are sent to the browser's normal download manager and are saved in the configured Downloads location. The browser may apply its own filename-conflict handling.

## **Side panel options**

### **Filename prefix**

An optional string placed at the beginning of each generated filename. For example, a prefix of `chapter_` produces names such as `chapter_0001.jpg`.

Leave the field empty to use numbered filenames without a prefix.

### **Image file size**

- **Minimum** — the smallest accepted file size, in bytes. `0` means no minimum.
- **Maximum** — the largest accepted file size, in bytes. `0` means no maximum.

The minimum must not be greater than the maximum when a maximum is set. If the source does not expose a measurable size, Hashirama may accept the image and log a warning rather than excluding it based on an unknown size.

### **Accepted extensions**

Enter a comma-separated list of extensions without leading dots. For example:

`jpg, jpeg, png, webp`

Only images matching the configured extension list are accepted. You can add another extension, such as `gif`, if you want to include that format.

### **Automatic scroll**

- **Enabled** — Hashirama scrolls the page while monitoring to help trigger lazy loading and discover images further down.
- **Disabled** — Hashirama monitors the page without automatically changing its scroll position.

You can change this setting from the side panel. The selected value also applies when starting a session.

## **Blob images and dynamically generated content**

Some websites do not place a permanent image URL directly in the page. Instead, their JavaScript creates a `Blob` and exposes it through a temporary `blob:` URL.

Hashirama includes a page-context bridge that observes Blob object URLs created by the page. When a Blob image is captured during an active session, Hashirama can enqueue it for processing even if it is not represented by a conventional `<img>` element or CSS background.

For best results on pages that generate images only after an interaction:

1. Open the page and start Hashirama.
2. Perform the action that causes the page to generate or display the images.
3. Keep the page open while the images are discovered and processed.

If a website creates its images before Hashirama starts, reload the page after installing or reloading the extension, then start the session and trigger the image-generating action again. Some websites may revoke temporary Blob URLs or use rendering mechanisms that are not exposed to the extension; support can therefore vary by site.

## **Troubleshooting**

### **The side panel does not open**

- Confirm that the extension is enabled at `chrome://extensions`.
- Check that the extension was loaded from the directory containing `manifest.json`.
- Reload the extension and refresh the webpage.

### **No images are discovered**

- Confirm that the session is active.
- Enable **Automatic scroll** if the page uses lazy loading.
- Trigger the website's image-loading action after starting Hashirama.
- Check the accepted extension and file-size filters.
- Open the developer console (`F12`) and inspect messages prefixed with `[Hashirama]`.

### **Images are discovered but are not downloaded**

The **Discovered** counter indicates detection, not successful download completion. Open the developer console and inspect the Hashirama messages for processing or download errors. Also check Chrome's Downloads page (`chrome://downloads`) and confirm that the browser is not blocking downloads.

### **The page opens a new tab**

When a new tab is opened from a tab with an active Hashirama session, the new tab can inherit the active session configuration and numbering state. If the new tab does not begin monitoring, verify that the extension is enabled on that site and refresh the tab.

## **Diagnostics**

Hashirama writes diagnostic messages to the page's developer console. To inspect them:

1. Open Developer Tools with `F12`.
2. Select the **Console** tab.
3. Filter for `Hashirama`.

Messages are grouped by component, including `Content`, `Background`, and `SidePanel`. Error messages are useful when reporting a problem; include the relevant console output and describe the page action that led to it. Avoid sharing private page content or authentication information.

## **Project structure**

The extension is loaded from the `src` directory.

- `manifest.json` — Manifest V3 configuration, permissions, side panel, and content-script registration.
- `background.js` — service worker responsible for browser downloads and tab session state.
- `content.js` — page monitoring, image discovery, filtering, sequencing, and download preparation.
- `blob-bridge.js` — runs in the page's main JavaScript world and reports Blob object URLs to the content script.
- `sidepanel.html` — side panel interface and controls.
- `sidepanel.js` — side panel behavior, session controls, and live counter.
- `hashirama.png` — extension icon.

## **Privacy and permissions**

Hashirama operates on webpages where its content scripts are allowed to run. Its declared permissions support downloads, tab/page interaction, side-panel presentation, and session-state storage.

The extension is intended to process images locally in the browser and use Chrome's download manager to save them. It does not require an external image-hosting service.

## **License**

See `LICENSE` for the project's license terms.