/**
 * Types for the Stagepass `format` module (`@stagepass/modules/dist/format.min.js`).
 *
 * Enable per project in tsconfig/jsconfig: `"types": ["@stagepass/loader", "@stagepass/modules/format"]`.
 * Only list modules whose script tag is actually on the Webflow site.
 *
 * Not included in `all.min.js`. Load `format.min.js` as its own script after the loader.
 */
import '@stagepass/loader';

export interface StagepassFormatAPI {
  /**
   * Rewrite opt-in `[data-sp-format]` elements under `root` (default `document`).
   * Types: `date` (optional `data-sp-format-style` short/medium/long/full),
   * `number`, `currency` (ISO code in `data-sp-format-currency`),
   * `year` (current four-digit year; optional `data-sp-format-year-from` range).
   * Locale: `data-sp-format-locale` on the element, else the page (`html`/`body`
   * attribute, then `document.documentElement.lang`, then `navigator.language`).
   * Stores the raw value in `data-sp-format-value` and never formats twice.
   * Leaves the element untouched when parsing or formatting fails.
   * Sets `textContent` only (never innerHTML). Returns the number rewritten.
   */
  run: (root?: ParentNode | null) => number;
}

declare module '@stagepass/loader' {
  interface StagepassAPI {
    /**
     * CMS date / number / currency / year helpers (`format` module). Not part of `all.min.js`.
     * Does not store anything on the device.
     * @example
     * if (sp.format) {
     *   sp.format.run();
     * }
     */
    format?: StagepassFormatAPI;
  }
}
