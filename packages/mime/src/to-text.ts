import { decodeEntities, RAW_TEXT, readTag, skipRawText } from "@mime/sanitize";

export function htmlToText(input: string): string {
  const out: string[] = [];
  let i = 0;

  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      out.push(input.slice(i));
      break;
    }
    if (lt > i) out.push(input.slice(i, lt));

    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end === -1 ? input.length : end + 3;
      continue;
    }
    if (input.startsWith("<!", lt) || input.startsWith("<?", lt)) {
      const end = input.indexOf(">", lt);
      i = end === -1 ? input.length : end + 1;
      continue;
    }

    const tag = readTag(input, lt);
    if (tag === null) {
      out.push("<");
      i = lt + 1;
      continue;
    }

    if (RAW_TEXT.has(tag.name)) {
      i = tag.closing ? tag.end : skipRawText(input, tag.end, tag.name);
      continue;
    }

    // A tag boundary is at minimum a word boundary; block-level ones are a line
    // break, so `<p>123456</p><p>is your code</p>` does not become one word.
    out.push(BLOCK.has(tag.name) ? "\n" : " ");
    i = tag.end;
  }

  return collapse(decodeEntities(out.join("")));
}

const BLOCK = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "div",
  "dd",
  "dl",
  "dt",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);

function collapse(value: string): string {
  return value
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n+/g, "\n")
    .trim();
}
