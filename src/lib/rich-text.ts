/**
 * The HTML a product's description may hold.
 *
 * The description is written in the back office with a formatting toolbar,
 * so it is not plain text any more — it is a small, controlled piece of
 * HTML. Because that HTML is later shown to a shopper, it is filtered
 * before it is stored and again before it is shown: only the tags and the
 * attributes below survive, and everything else is thrown away.
 *
 * The list is deliberately short. A description is a paragraph or two of
 * prose about a console — it needs bold, headings, lists and links, and it
 * needs nothing else. Anything that could carry a script, a frame or a
 * tracking pixel is not on the list, and a tag that is not on the list is
 * removed while the words inside it are kept.
 *
 * The filter itself is `sanitize-html`, which parses the markup properly
 * and cannot be fooled by a malformed tag. The version that was here
 * before was a pattern that matched tags by hand, and a tag carrying an
 * odd number of quotes did not match it — so such a tag was never looked
 * at and was written out as it came in, which let an event handler
 * through. A parser does not have that hole: whatever it cannot make
 * sense of, it refuses.
 *
 * The filter runs without a browser, so it can be used on the server as
 * well as in the editor.
 */
import sanitizeHtml from "sanitize-html";

/** The tags a description may use. */
const ALLOWED_TAGS = [
  "p",
  "br",
  "hr",
  "div",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "del",
  "ins",
  "mark",
  "small",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "ul",
  "ol",
  "li",
  "code",
  "pre",
  "sub",
  "sup",
  "a",
];

/** The attributes each tag may keep. */
const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  a: ["href", "title", "target", "rel"],
  span: ["style"],
  p: ["style"],
  div: ["style"],
  ul: ["style"],
  ol: ["style"],
  li: ["style"],
  h2: ["style"],
  h3: ["style"],
  h4: ["style"],
  h5: ["style"],
  h6: ["style"],
  mark: ["style"],
  blockquote: ["style"],
};

/**
 * The style properties a description may carry, and what each may say.
 *
 * The library wants them keyed by tag first and by property second. The
 * tag is `*` — every tag — because the list of tags that may carry a
 * `style` at all is settled by the attributes above.
 */
const ALLOWED_STYLES: Record<string, Record<string, RegExp[]>> = {
  "*": {
    "font-size": [/^\d{1,4}(\.\d{1,2})?(px|em|rem|pt|%)?$/i],
    color: [/^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s,.%]+\))$/i],
    "background-color": [/^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s,.%]+\))$/i],
    "font-weight": [/^(normal|bold|bolder|lighter|[1-9]00)$/i],
    "font-style": [/^(normal|italic|oblique)$/i],
    "text-decoration": [/^(none|underline|line-through|overline)$/i],
    "text-align": [/^(left|right|center|justify)$/i],
  },
};

/** The schemes a link may use. Everything else is refused. */
const SAFE_SCHEMES = new Set(["http", "https", "mailto", "tel"]);

/**
 * The named entities that matter to a URL.
 *
 * A browser reads `&#106;avascript:` as `javascript:`, so the check has
 * to read it the same way before it decides. These are the ones that can
 * change what a link points at.
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  colon: ":",
  gt: ">",
  lt: "<",
  nbsp: " ",
  newline: "\n",
  quot: '"',
  tab: "\t",
};

/**
 * Reads the entities in a string the way a browser would.
 *
 * A number written as `&#106;` or `&#x6a;` is a character, and so is
 * `&colon;`. A browser turns them into the character before it looks at
 * the URL, so the check has to do the same.
 */
function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(#[xX]?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);?/g,
    (whole, body: string) => {
      if (body[0] === "#") {
        const isHex = body[1] === "x" || body[1] === "X";
        const code = Number.parseInt(isHex ? body.slice(2) : body.slice(1), isHex ? 16 : 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
        try {
          return String.fromCodePoint(code);
        } catch {
          return whole;
        }
      }
      const named = NAMED_ENTITIES[body.toLowerCase()];
      return named ?? whole;
    }
  );
}

/**
 * Whether a link may be put in a description.
 *
 * The editor asks this before it makes the link, and the filter asks it
 * again before the link is kept — so the two agree, and a link the editor
 * allows is a link the description keeps.
 *
 * A link with no scheme is a link within the shop — a path, an anchor or
 * a query — and is allowed. A link with a scheme must name one of the
 * four above.
 */
export function isSafeLink(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;

  // The characters a browser throws away inside a URL are thrown away
  // here too, so that `java&#9;script:` is read as `javascript:`.
  const decoded = decodeHtmlEntities(trimmed)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();

  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(decoded);
  if (!scheme) return true;
  return SAFE_SCHEMES.has(scheme[1].toLowerCase());
}

/**
 * The tags whose contents go with them.
 *
 * The words inside a `<script>` are code, not prose, and leaving them
 * behind would put `alert(1)` on the page as text.
 */
const NON_TEXT_TAGS = [
  "script",
  "style",
  "textarea",
  "option",
  "iframe",
  "object",
  "embed",
  "applet",
  "svg",
  "math",
  "template",
  "noscript",
];

/**
 * The HTML of a description, with everything unsafe taken out.
 *
 * A tag that is not on the list is removed and the words inside it are
 * kept, so a description written with the wrong tag still reads properly.
 */
export function sanitizeRichText(html: string): string {
  if (!html) return "";

  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedStyles: ALLOWED_STYLES,

    // A tag that is not on the list goes, and the words inside it stay.
    disallowedTagsMode: "discard",

    // The words inside these are code, not prose, and go with them.
    nonTextTags: NON_TEXT_TAGS,

    // Only these four schemes. A link with no scheme — a path, an anchor,
    // a query — is a link within the shop and is allowed.
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { a: ["http", "https", "mailto", "tel"] },
    allowProtocolRelative: false,

    // A link that opens a new tab must not hand the new tab a handle on
    // this one.
    transformTags: {
      a: (tagName, attribs) => {
        const next = { ...attribs };
        if ("target" in next) {
          next.target = "_blank";
          next.rel = "noopener noreferrer";
        }
        return { tagName, attribs: next };
      },
    },
  });
}

/**
 * The plain words of a description.
 *
 * Used where a description has to be a single line — a search result, a
 * card, the summary a screen reader reads out.
 */
export function richTextToPlain(html: string): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether a description holds anything but plain words.
 *
 * A description that was written before the editor existed holds plain
 * text, and there is no reason to treat it as markup.
 */
export function isPlainText(html: string): boolean {
  return !/<[a-zA-Z/!]/.test(html);
}

/**
 * The description as it is written into the row.
 *
 * Plain words are kept exactly as they were typed, so that the products
 * that were written before the editor existed are not changed by it.
 * Anything that holds markup is filtered first.
 */
export function prepareRichText(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (isPlainText(trimmed)) return trimmed;
  return sanitizeRichText(trimmed).trim() || null;
}
