// A short list of words that are abusive in any sentence, in English, Hindi and
// Tamil. Words that depend on context are left to the AI check.
const ANYWHERE = [
  "fuck", "bitch", "asshole",
  "chutiya", "chutiye", "madarchod", "behenchod", "bhenchod", "benchod", "bhosdi", "bhosadi",
  "चूतिय", "मादरचोद", "बहनचोद", "भेनचोद", "भोसड़ी",
  "thevidiya", "thevdiya",
].map(normalise);

// Only as whole words, because they also sit inside harmless ones, like Scunthorpe.
const WHOLE = new Set(
  [
    "cunt", "cunts", "slut", "sluts", "whore", "whores", "bastard", "bastards",
    "nigger", "niggers", "nigga", "niggas", "faggot", "faggots", "kys",
    "gandu", "harami", "punda", "गांडू", "हरामी",
  ].map(normalise),
);

const PHRASES = ["kill yourself", "kill urself"];

const LOOKALIKES: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s",
};

/** Undoes common tricks: accents, invisible characters, "sh1t" and "shiiiit". */
function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]|\p{Cf}/gu, "")
    .toLowerCase()
    .replace(/[013457@$]/g, (char) => LOOKALIKES[char]!)
    .replace(/!(?=\p{L})/gu, "i")
    .replace(/(\p{L})\1{2,}/gu, "$1");
}

export function hasBlockedWord(text: string): boolean {
  const words = normalise(text)
    .split(/[^\p{L}\p{M}*]+/u)
    .map((word) => word.replace(/^\*+|\*+$/g, ""))
    .filter(Boolean);
  // "f u c k" and "f.u.c.k" become one word.
  const spelledOut = words
    .map((word) => (word.length === 1 ? word : " "))
    .join("")
    .split(/ +/)
    .filter((word) => word.length >= 3);

  const sentence = ` ${words.join(" ")} `;
  return (
    [...words, ...spelledOut].some(isBlocked) ||
    PHRASES.some((phrase) => sentence.includes(` ${phrase} `))
  );
}

function isBlocked(word: string): boolean {
  if (!word.includes("*")) return WHOLE.has(word) || ANYWHERE.some((bad) => word.includes(bad));
  // "f*ck": each star stands for one letter. Mostly stars could be any word.
  const stars = word.split("*").length - 1;
  if (stars * 2 > word.length - stars) return false;
  const pattern = word.replaceAll("*", ".");
  return (
    [...WHOLE].some((bad) => new RegExp(`^${pattern}$`, "u").test(bad)) ||
    ANYWHERE.some((bad) => new RegExp(`^${pattern}`, "u").test(bad))
  );
}
