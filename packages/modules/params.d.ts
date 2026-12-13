/**
 * Types for the Stagepass `params` module (`@stagepass/modules/dist/params.min.js`).
 *
 * Enable per project in tsconfig/jsconfig: `"types": ["@stagepass/loader", "@stagepass/modules/params"]`.
 * Only list modules whose script tag is actually on the Webflow site.
 *
 * Not included in `all.min.js`. Load `params.min.js` as its own script after the loader.
 */
import '@stagepass/loader';

export interface StagepassParamsAPI {
  /**
   * Value of a tracked query parameter on the current URL, or `null`.
   * Names are matched case-insensitively against the tracked list.
   * Values are decoded (`URLSearchParams`), trimmed, stripped of control
   * characters, and capped at 200 characters.
   */
  get: (name: string) => string | null;
  /**
   * Plain object of tracked parameters present on the current URL.
   * Keys are the canonical (lowercase) tracked names.
   */
  all: () => Record<string, string>;
  /**
   * Write tracked values into matching fields under `root` (default `document`).
   * Matches `input[name]` of type text/hidden and `[data-sp-param]`.
   * Does not overwrite a non-empty `.value` unless `data-sp-param-overwrite`
   * is set. Never fills the same field twice. Sets `.value` only (never innerHTML).
   * Returns the number of fields written.
   */
  fill: (root?: ParentNode | null) => number;
  /**
   * Append tracked query values from the current URL onto same-origin
   * `a[href]` under `root` (default `document`). Never overwrites a
   * param already on the link. Skips `mailto:`, `tel:`, `javascript:`,
   * hash-only hrefs, `download` links, and `data-sp-params-skip`.
   * Values use the same hygiene as `fill()`. Returns the number of
   * links whose `href` was updated. Auto-runs only when the params
   * script has `data-stagepass-params-links="true"` (ready, added `a`
   * nodes, and `sp.webflow.on('render')` when the webflow module is
   * present).
   */
  links: (root?: ParentNode | null) => number;
  /**
   * Add extra query names to the tracked list (case-insensitive).
   * Default list: `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`,
   * `utm_content`. Click-ids (`gclid`, `fbclid`, `msclkid`) are not
   * tracked unless added here or via `data-stagepass-params-track` on
   * the params script tag (comma or space separated).
   */
  track: (...names: string[]) => void;
}

declare module '@stagepass/loader' {
  interface StagepassAPI {
    /**
     * UTM helpers (`params` module). Not part of `all.min.js`.
     * Click-ids (`gclid`, `fbclid`, `msclkid`) are opt-in via `track(...)`
     * or `data-stagepass-params-track` on the params script tag.
     * Internal links: `links()` or `data-stagepass-params-links="true"`.
     * Does not store anything on the device.
     * @example
     * if (sp.params) {
     *   sp.params.fill();
     *   sp.params.links();
     * }
     */
    params?: StagepassParamsAPI;
  }
}
