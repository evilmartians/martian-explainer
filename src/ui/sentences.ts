// Where the sentences of a block of text are: what "sentence hover" lights up (sentenceHover.ts).

const ABBREVIATION = /(?:^|[^\p{L}])(?:e\.g|i\.e|vs|cf|approx|Mr|Mrs|Ms|Dr|Fig)$/iu;
const CLOSERS = ")]\"'”’»";
const SPACE = /\s/;
const LOWER = /\p{Ll}/u;

/**
 * The sentences of `text` as `[from, to)` offsets, without the white space around them.
 * ".", "?" and "!" end one when white space (or the end of the text) follows; ";" and ":" do not.
 * Not an end: a dot inside code (`code(i)` says which characters are), one with no space after it
 * ("2.5", "v1.2", "orders.ts"), one followed by a lower-case word, and the dot of "e.g.", "i.e.", "vs." and the like.
 */
export function splitSentences(text: string, code: (i: number) => boolean = () => false): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const push = (from: number, to: number) => {
    while (from < to && SPACE.test(text[from])) from++;
    while (to > from && SPACE.test(text[to - 1])) to--;
    if (to > from) out.push([from, to]);
  };
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (!".?!".includes(text[i]) || code(i)) continue;
    let j = i + 1;
    while (j < text.length && !code(j) && CLOSERS.includes(text[j])) j++;
    if (j < text.length && !SPACE.test(text[j])) continue;
    let k = j;
    while (k < text.length && SPACE.test(text[k])) k++;
    if (k < text.length) {
      if (!code(k) && LOWER.test(text[k])) continue;
      if (text[i] === "." && ABBREVIATION.test(text.slice(0, i))) continue;
    }
    push(from, j);
    from = k;
    i = k - 1;
  }
  push(from, text.length);
  return out;
}
