/** The words and sentences of a post, for searching and for suggesting links. */

/** Makes case, Turkish letters and marks not matter. The order counts: lower-casing "İ" first leaves a loose dot behind. */
export const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı", "i").replace(/[‘’]/g, "'");

/**
 * The words of a text that are long enough to say what it is about, each as it is first written. The keys are folded
 * and cut to five characters, so that most Turkish endings don't matter.
 */
export function toStems(text: string): Map<string, string> {
  const stems = new Map<string, string>();
  for (const [word] of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    const letters = [...fold(word)];
    const stem = letters.slice(0, 5).join("");
    if (letters.length >= 4 && !stems.has(stem)) stems.set(stem, word);
  }
  return stems;
}

/** The sentences of one line of prose. A code span inside it is never split. */
function splitLine(line: string): string[] {
  const withoutCode = line.replace(/(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)/g, (code) => "x".repeat(code.length));
  const starts = [0, ...Array.from(withoutCode.matchAll(/[.?!…]\s+/g), (end) => end.index + end[0].length)];
  return starts.map((start, index) => line.slice(start, starts[index + 1]));
}

/** The sentences of a Markdown text as written. In a code block, fenced or indented, every line is one. */
function toSentences(markdown: string): string[] {
  let fence: string | undefined;
  let inList = false;
  let mayIndentCode = true;
  const sentences = markdown.split(/\r?\n/).flatMap((line) => {
    const [, marks, rest] = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marks?.startsWith(fence) && !rest!.trim()) fence = undefined;
      return [line];
    }
    if (marks && !(marks.startsWith("`") && rest!.includes("`"))) {
      fence = marks;
      return [line];
    }
    if (!line.trim()) {
      mayIndentCode = true;
      return [];
    }
    if (mayIndentCode && !inList && /^(?: {4}|\t)/.test(line)) return [line];
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) inList = true;
    else if (mayIndentCode && /^\S/.test(line)) inList = false;
    mayIndentCode = false;
    return splitLine(line);
  });
  return sentences.map((sentence) => sentence.trim()).filter(Boolean);
}

/** The first sentence with the highest count, or undefined when every count is zero. */
export function findBestSentence(markdown: string, count: (sentence: string) => number): string | undefined {
  let best: string | undefined;
  let most = 0;
  for (const sentence of toSentences(markdown)) {
    const found = count(sentence);
    if (found > most) [best, most] = [sentence, found];
  }
  return best;
}
