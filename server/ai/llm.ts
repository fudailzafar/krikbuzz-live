const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GROQ_MODEL = "openai/gpt-oss-20b";

export type JsonRequest = {
  /** What to do. Never put a fan's words here. */
  system: string;
  /** The text to work on. */
  input: string;
  /** JSON Schema of the answer. Groq needs every field required. */
  schema: object;
  /** Limit for each provider. */
  timeoutMs: number;
  /** Work nobody is waiting for. It never uses the backup, which has a small daily limit. */
  background?: boolean;
  /** A little more thinking, for questions that need it. */
  careful?: boolean;
};

/** The provider refused to read the input because of what it says. */
export class InputRefused extends Error {}

export type Llm = { askJson(request: JsonRequest): Promise<unknown> };
type Keys = { geminiKey?: string; groqKey?: string };
type Provider = { name: string; ask(request: JsonRequest): Promise<string> };

/** Asks Gemini, then Groq if Gemini fails. Null when no key is set. */
export function createLlm({ geminiKey, groqKey }: Keys): Llm | null {
  const providers: Provider[] = [];
  if (geminiKey) providers.push({ name: "Gemini", ask: (r) => askGemini(geminiKey, r) });
  if (groqKey) providers.push({ name: "Groq", ask: (r) => askGroq(groqKey, r) });
  if (providers.length === 0) return null;

  return {
    async askJson(request) {
      for (const provider of request.background ? providers.slice(0, 1) : providers) {
        try {
          const reply = await provider.ask(request);
          // Models sometimes wrap the JSON in a code fence or a short sentence.
          return JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
        } catch (err) {
          if (err instanceof InputRefused) throw err;
          console.warn(`${provider.name} failed:`, (err as Error).message);
        }
      }
      throw new Error("No AI provider answered");
    },
  };
}

async function post<T>(url: string, headers: Record<string, string>, body: object, timeoutMs: number) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

type GeminiReply = {
  promptFeedback?: { blockReason?: string };
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
};
type GroqReply = { choices?: { message?: { content?: string } }[] };

async function askGemini(key: string, { system, input, schema, timeoutMs, careful }: JsonRequest): Promise<string> {
  const data = await post<GeminiReply>(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    { "x-goog-api-key": key },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: input }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: schema,
        thinkingConfig: { thinkingLevel: careful ? "LOW" : "MINIMAL" },
      },
    },
    timeoutMs,
  );
  if (data.promptFeedback?.blockReason) throw new InputRefused(data.promptFeedback.blockReason);
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return parts.filter((part) => !part.thought).map((part) => part.text ?? "").join("");
}

async function askGroq(key: string, { system, input, schema, timeoutMs }: JsonRequest): Promise<string> {
  const data = await post<GroqReply>(
    "https://api.groq.com/openai/v1/chat/completions",
    { authorization: `Bearer ${key}` },
    {
      model: GROQ_MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: input },
      ],
      reasoning_effort: "low",
      response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } },
    },
    timeoutMs,
  );
  return data.choices?.[0]?.message?.content ?? "";
}
