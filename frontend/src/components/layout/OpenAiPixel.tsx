import { env } from '@/lib/env';

/**
 * Browser time zones of the EEA, the UK and Switzerland (plus the rest of Europe, which errs on the side of asking).
 * The site has no consent banner yet and, unlike Google's Consent Mode `region` setting, the OpenAI Pixel has no
 * server-side geolocation, so the loader uses the visitor's time zone as the region signal: in these zones it calls
 * `oaiq("consent", false)` before `init`, so the Pixel sends no measurement pings and sets no cookies.
 */
export const CONSENT_REQUIRED_TIME_ZONE_PREFIXES = ['Europe/'];
export const CONSENT_REQUIRED_TIME_ZONES = [
  'Atlantic/Reykjavik', 'Atlantic/Canary', 'Atlantic/Madeira', 'Atlantic/Azores', 'Atlantic/Faroe', 'Arctic/Longyearbyen',
  'Asia/Nicosia', 'Asia/Famagusta', 'WET', 'CET', 'MET', 'EET',
];

/** OpenAI Ads Manager pixel ids are short base62 strings (e.g. GHogzFSPF4WNAEqHaFRJTW). */
export const isOpenAiPixelId = (id: string) => /^[A-Za-z0-9]{10,40}$/.test(id);

/**
 * OpenAI's (ChatGPT ads) measurement Pixel loader as one inline script, so its hash goes into each page's CSP (see
 * csp-lib.mjs). The queue stub and async load of bzrcdn.openai.com/sdk/oaiq.min.js are OpenAI's snippet as given; added
 * around it: skipped on /admin/ (staff pages), and consent is denied before `init` in consent-required regions (see above)
 * and when the browser sends Global Privacy Control. Skipped entirely in builds without NEXT_PUBLIC_OPENAI_PIXEL_ID.
 */
export function openAiPixelLoader(pixelId: string, debug: boolean) {
  if (!isOpenAiPixelId(pixelId)) throw new Error(`Not an OpenAI Pixel id: ${pixelId}`);
  return [
    '(function(w,d,s,u){',
    "if(w.location.pathname.indexOf('/admin')===0||w.oaiq)return;",
    'var q=function(){q.q.push(arguments)};q.q=[];w.oaiq=q;',
    'var tz="";try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch(e){}',
    `var ask=${JSON.stringify(CONSENT_REQUIRED_TIME_ZONES)}.indexOf(tz)>=0||${JSON.stringify(CONSENT_REQUIRED_TIME_ZONE_PREFIXES)}.some(function(p){return tz.indexOf(p)===0});`,
    "if(ask||(w.navigator&&w.navigator.globalPrivacyControl===true))q('consent',false);",
    'var j=d.createElement(s);j.async=1;j.src=u;var f=d.getElementsByTagName(s)[0];',
    'if(f&&f.parentNode)f.parentNode.insertBefore(j,f);else d.head.appendChild(j);',
    `q('init',${JSON.stringify({ pixelId, debug })});`,
    '})(window,document,"script","https://bzrcdn.openai.com/sdk/oaiq.min.js");',
  ].join('');
}

export function OpenAiPixel() {
  if (!env.openAiPixelId) return null;
  return <script id="openai-pixel-loader" dangerouslySetInnerHTML={{ __html: openAiPixelLoader(env.openAiPixelId, env.openAiPixelDebug) }} />;
}
