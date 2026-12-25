// A short list of words that are abusive in any sentence, in English, Hindi and
// Tamil. Words that depend on context are left to the AI check.
const ANYWHERE = [
  "fuck", "bitch", "asshole",
  "chutiya", "chutiye", "madarchod", "behenchod", "bhenchod", "benchod", "bhosdi", "bhosadi",
  "चूतिय", "मादरचोद", "बहनचोद", "भेनचोद", "भोसड़ी",
  "thevidiya", "thevdiya", "thevadiya", "தேவிடிய",
].map(normalise);

// Only as whole words, because they also sit inside harmless ones, like Scunthorpe.
const WHOLE = new Set(
  [
    "cunt", "cunts", "slut", "sluts", "whore", "whores", "bastard", "bastards",
    "nigger", "niggers", "nigga", "niggas", "faggot", "faggots", "kys",
    "shit", "shitty", "bullshit", "shithead", "dickhead", "dickheads", "wanker", "wankers",
    "cocksucker", "dumbass", "douchebag", "scumbag", "retard", "retards", "retarded",
    "gandu", "harami", "haramzada", "haramzade", "haramkhor", "kamina", "kamine", "kameena", "kameene",
    "bsdk", "gaand", "chut", "lavda", "lavde", "lawda", "lawde", "गांडू", "हरामी", "कमीना", "कमीने", "रंडी",
    "punda", "pundai", "pundamavane", "koothi", "mayiru", "புண்டை", "கூதி",
  ].map(normalise),
);

const PHRASES = ["kill yourself", "kill urself"];

// Insults and threats aimed at the reader, for when no AI can judge the message.
// "You idiot" is one. "What an idiotic run out" and "kill the game" are not.
const AIMED = [
  /\b(you|u|ur)( (are|r|re|all|such|just|a|an|the|absolute|complete|total|bloody|damn|big|biggest))* (idiots?|morons?|stupid|dumb|fools?|losers?|scum|worthless|pathetic)\b/,
  /\b(i|im)( (will|ll|am|m|going to|gonna|want to|wanna|swear|find you and))* (kill|murder|stab|rape|hurt) (you|u)\b/,
  /\b(go (and )?die(?! hard)|hope you die|drop dead)\b/,
  /\b(tu|tum|tera|teri|abe|oye)( (to|hai|ek|sala|saala|bada))* (kutta|kutte|kutti|bewakoof|bevkoof|gadha|gadhe)\b/,
  /\b(kutte (ki|ke|ka)|teri maa ki|suar ke|poda naaye|po da naaye)\b/,
];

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

function wordsIn(text: string): string[] {
  return normalise(text)
    .split(/[^\p{L}\p{M}*]+/u)
    .map((word) => word.replace(/^\*+|\*+$/g, ""))
    .filter(Boolean);
}

/** A stricter check than hasBlockedWord. It is used only when the AI can't be asked. */
export function looksAimed(text: string): boolean {
  const sentence = wordsIn(text).join(" ");
  return AIMED.some((pattern) => pattern.test(sentence));
}

export function hasBlockedWord(text: string): boolean {
  const words = wordsIn(text);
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
