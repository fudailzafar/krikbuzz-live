import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

/** An error whose message is safe to show to the user. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const handleErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else if (err instanceof ZodError) {
    res.status(400).json({ error: err.issues[0]?.message ?? "Invalid request" });
  } else if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) {
    // Express marks bad input, such as broken JSON, with a 4xx status.
    res.status(err.status).json({ error: "Invalid request" });
  } else {
    console.error(err);
    res.status(500).json({ error: "Something went wrong" });
  }
};
